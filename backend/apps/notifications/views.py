from django.db import models as db_models
from django.db.models import Count, Max, OuterRef, Prefetch, Q, Subquery
from django.utils import timezone
from django.utils.dateparse import parse_datetime
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.response import Response

from apps.accounts.models import User, UserType
from apps.accounts.permissions import has_permission
from apps.clients.models import Client
from apps.core.modules import ADD, EDIT, NOTIFICATIONS, VIEW
from apps.core.viewsets import ModuleViewSet
from apps.orders.models import Order
from apps.orders.views import can_view_all_orders
from apps.quotations.models import Quotation

from .models import InboxMessage, InboxReadCursor, Notification, NotificationRead
from .serializers import InboxMessageSerializer, NotificationSerializer


class NotificationViewSet(ModuleViewSet):
    """Notifications + WhatsApp-style Client & Team Inbox."""

    serializer_class = NotificationSerializer
    module_name = NOTIFICATIONS
    http_method_names = ["get", "post", "head", "options"]

    def check_permissions(self, request):
        user = getattr(request, "user", None)
        if not user or not user.is_authenticated:
            self.permission_denied(request)

        action_name = getattr(self, "action", None)
        if action_name in ("read", "dismiss", "mark_all_read", "mark_thread_read"):
            if not (user.is_superuser or has_permission(user, NOTIFICATIONS, VIEW)):
                self.permission_denied(request, message="You do not have permission to view notifications.")
            return

        if action_name == "send_message":
            if getattr(user, "is_portal_client", False):
                if not has_permission(user, NOTIFICATIONS, VIEW):
                    self.permission_denied(request, message="You do not have permission to send messages.")
                return
            if not (
                user.is_superuser
                or has_permission(user, NOTIFICATIONS, ADD)
                or has_permission(user, NOTIFICATIONS, EDIT)
            ):
                self.permission_denied(request, message="You do not have permission to reply in Inbox.")
            return

        super().check_permissions(request)

    def _base_queryset_for_user(self, user, org):
        qs = Notification.objects.filter(organization=org).select_related(
            "order__client", "client", "quotation__client"
        ).prefetch_related(
            Prefetch("reads", queryset=NotificationRead.objects.filter(user=user), to_attr="my_reads")
        )

        if getattr(user, "is_portal_client", False):
            client = getattr(user, "linked_client", None)
            if not client:
                return qs.none()
            return (
                qs.filter(audience__in=[Notification.AUDIENCE_CLIENT, Notification.AUDIENCE_ALL])
                .filter(Q(client=client) | Q(order__client=client) | Q(quotation__client=client))
                .exclude(event_type=Notification.CLIENT_ORDER_REQUESTED)
            )

        staff_qs = qs.filter(audience__in=[Notification.AUDIENCE_STAFF, Notification.AUDIENCE_ALL]).exclude(
            event_type__in=[Notification.ORDER_APPROVED, Notification.ORDER_REJECTED]
        )
        if can_view_all_orders(user):
            return staff_qs
        return staff_qs.filter(
            Q(order__created_by=user)
            | Q(order__is_visible_to_staff=True)
            | Q(order__isnull=True)
        )

    def get_queryset(self):
        qs = self._base_queryset_for_user(self.request.user, self.request.organization)
        since = self.request.query_params.get("since")
        if since:
            dt = parse_datetime(since)
            if dt:
                qs = qs.filter(created_at__gt=dt)
        return qs

    def list(self, request, *args, **kwargs):
        resp = super().list(request, *args, **kwargs)
        # Also return fast total unread chat messages count for Topbar Bell badge
        user = request.user
        org = getattr(request, "organization", None)
        unread_chat = 0
        if org and isinstance(resp.data, dict):
            if getattr(user, "is_portal_client", False):
                client = getattr(user, "linked_client", None)
                if client:
                    cursor = InboxReadCursor.objects.filter(
                        user=user, organization=org, channel=InboxMessage.CHANNEL_CLIENT, client=client
                    ).first()
                    msg_qs = InboxMessage.objects.filter(
                        organization=org, channel=InboxMessage.CHANNEL_CLIENT, client=client
                    ).exclude(sender=user)
                    if cursor:
                        msg_qs = msg_qs.filter(created_at__gt=cursor.last_read_at)
                    unread_chat = msg_qs.count()
            else:
                cursors = {
                    (c.channel, c.client_id): c.last_read_at
                    for c in InboxReadCursor.objects.filter(user=user, organization=org)
                }
                latest_per_thread = (
                    InboxMessage.objects.filter(organization=org)
                    .exclude(sender=user)
                    .values("channel", "client_id")
                    .annotate(latest=Max("created_at"), total=Count("id"))
                )
                for row in latest_per_thread:
                    last_read = cursors.get((row["channel"], row["client_id"]))
                    if last_read is None or row["latest"] > last_read:
                        q = InboxMessage.objects.filter(
                            organization=org,
                            channel=row["channel"],
                            client_id=row["client_id"],
                        ).exclude(sender=user)
                        if last_read:
                            q = q.filter(created_at__gt=last_read)
                        unread_chat += q.count()

            base_qs = self._base_queryset_for_user(user, org)
            read_or_dismissed_ids = (
                NotificationRead.objects.filter(user=user)
                .filter(Q(read_at__isnull=False) | Q(is_dismissed=True))
                .values_list("notification_id", flat=True)
            )
            unread_notifs = base_qs.exclude(id__in=read_or_dismissed_ids).count()
            resp.data["unread_notification_count"] = unread_notifs
            resp.data["unread_chat_count"] = unread_chat
            resp.data["total_unread_count"] = unread_notifs + unread_chat
        return resp

    def _is_pending_client_approval(self, notification):
        return (
            notification.event_type == Notification.CLIENT_ORDER_REQUESTED
            and getattr(notification.order, "approval_status", None) == "pending_approval"
        )

    @action(detail=True, methods=["post"])
    def read(self, request, pk=None):
        notification = self.get_object()
        if self._is_pending_client_approval(notification):
            return Response(
                {"detail": "Respond to this client order request (Accept or Decline) before clearing its notification."},
                status=400,
            )
        row, _ = NotificationRead.objects.get_or_create(user=request.user, notification=notification)
        row.read_at = timezone.now()
        row.save(update_fields=["read_at"])
        return Response(self.get_serializer(notification).data)

    @action(detail=True, methods=["post"])
    def dismiss(self, request, pk=None):
        notification = self.get_object()
        if self._is_pending_client_approval(notification):
            return Response(
                {"detail": "Respond to this client order request (Accept or Decline) before dismissing its notification."},
                status=400,
            )
        row, _ = NotificationRead.objects.get_or_create(user=request.user, notification=notification)
        row.is_dismissed = True
        row.save(update_fields=["is_dismissed"])
        return Response(self.get_serializer(notification).data)

    @action(detail=False, methods=["post"], url_path="mark-all-read")
    def mark_all_read(self, request):
        now = timezone.now()
        qs = self._base_queryset_for_user(request.user, request.organization)
        marked = 0
        for notif in qs[:200]:
            if self._is_pending_client_approval(notif):
                continue
            row, created = NotificationRead.objects.get_or_create(user=request.user, notification=notif)
            if not row.read_at:
                row.read_at = now
                row.save(update_fields=["read_at"])
                marked += 1
        return Response({"marked": marked})

    @action(detail=False, methods=["get"], url_path="inbox-threads")
    def inbox_threads(self, request):
        """Lightweight indexed thread list: 1 thread per Client + Internal Team Chat (staff only)."""
        user = request.user
        org = getattr(request, "organization", None)
        if not org:
            return Response({"threads": []})

        is_portal = getattr(user, "is_portal_client", False)
        cursors = {
            (c.channel, c.client_id): c.last_read_at
            for c in InboxReadCursor.objects.filter(user=user, organization=org)
        }

        threads = []

        if is_portal:
            client = getattr(user, "linked_client", None)
            if not client:
                return Response({"threads": []})
            cursor_dt = cursors.get((InboxMessage.CHANNEL_CLIENT, client.id))
            msgs = InboxMessage.objects.filter(
                organization=org, channel=InboxMessage.CHANNEL_CLIENT, client=client
            )
            last_msg = msgs.order_by("-created_at").select_related("sender").first()
            unread_msgs = msgs.exclude(sender=user)
            if cursor_dt:
                unread_msgs = unread_msgs.filter(created_at__gt=cursor_dt)

            notifs = self._base_queryset_for_user(user, org).filter(
                Q(client=client) | Q(order__client=client) | Q(quotation__client=client)
            )
            last_notif = notifs.first()

            last_msg_dt = last_msg.created_at if last_msg else None
            last_notif_dt = last_notif.created_at if last_notif else None
            if last_msg_dt and (not last_notif_dt or last_msg_dt >= last_notif_dt):
                preview = last_msg.body[:90] or last_msg.attachment_name or "Attachment"
                last_at = last_msg_dt
            elif last_notif:
                preview = last_notif.title
                last_at = last_notif_dt
            else:
                preview = "Start a conversation with Ananta Graphics"
                last_at = None

            threads.append({
                "key": f"client:{client.id}",
                "channel": InboxMessage.CHANNEL_CLIENT,
                "client_id": client.id,
                "title": "Ananta Graphics Team",
                "subtitle": client.company.company_name if client.company else client.client_name,
                "preview": preview,
                "last_at": last_at.isoformat() if last_at else None,
                "unread_count": unread_msgs.count(),
                "pending_approvals": 0,
            })
            return Response({"threads": threads, "can_send": True})

        # Staff / Admin view:
        # 1. Internal Team Chat thread
        team_cursor = cursors.get((InboxMessage.CHANNEL_TEAM, None))
        team_msgs = InboxMessage.objects.filter(organization=org, channel=InboxMessage.CHANNEL_TEAM)
        last_team = team_msgs.order_by("-created_at").select_related("sender").first()
        unread_team = team_msgs.exclude(sender=user)
        if team_cursor:
            unread_team = unread_team.filter(created_at__gt=team_cursor)

        threads.append({
            "key": "team",
            "channel": InboxMessage.CHANNEL_TEAM,
            "client_id": None,
            "title": "Internal Team Chat",
            "subtitle": "Admin & Staff only (hidden from clients)",
            "preview": (
                f"{last_team.sender.get_full_name() or last_team.sender.username}: {last_team.body[:80] or last_team.attachment_name}"
                if last_team and last_team.sender
                else (last_team.body[:80] if last_team else "Internal notes and coordination")
            ),
            "last_at": last_team.created_at.isoformat() if last_team else None,
            "unread_count": unread_team.count(),
            "pending_approvals": 0,
        })

        # 2. Client threads: ONLY clients with active Client Portal access (+ Team Chat above)
        portal_client_ids = list(
            User.objects.filter(
                is_active=True,
                linked_client__isnull=False,
                linked_client__organization=org,
                linked_client__is_deleted=False,
            )
            .filter(
                Q(user_type=UserType.PORTAL_USER)
                | Q(role__name__iexact="client")
                | Q(role__name__iexact="customer")
            )
            .values_list("linked_client_id", flat=True)
            .distinct()
        )

        clients = []
        if portal_client_ids:
            latest_msg_sub = (
                InboxMessage.objects.filter(
                    organization=org, channel=InboxMessage.CHANNEL_CLIENT, client_id=OuterRef("pk")
                )
                .order_by("-created_at", "-id")
                .values("id")[:1]
            )
            latest_notif_sub = (
                Notification.objects.filter(organization=org, client_id=OuterRef("pk"))
                .order_by("-created_at", "-id")
                .values("id")[:1]
            )
            clients = list(
                Client.objects.filter(id__in=portal_client_ids, organization=org, is_deleted=False)
                .select_related("company")
                .annotate(last_msg_id=Subquery(latest_msg_sub), last_notif_id=Subquery(latest_notif_sub))
                .order_by("client_name")
            )

        msg_ids = [c.last_msg_id for c in clients if c.last_msg_id]
        latest_msgs = {
            m.client_id: m
            for m in InboxMessage.objects.filter(id__in=msg_ids).select_related("sender")
        } if msg_ids else {}

        notif_ids = [c.last_notif_id for c in clients if c.last_notif_id]
        latest_notifs = {
            n.client_id: n
            for n in Notification.objects.filter(id__in=notif_ids)
        } if notif_ids else {}

        pending_counts = (
            {
                r["client_id"]: r["cnt"]
                for r in Order.objects.filter(
                    organization=org,
                    client_id__in=portal_client_ids,
                    approval_status=Order.APPROVAL_PENDING,
                )
                .values("client_id")
                .annotate(cnt=Count("id"))
            }
            if portal_client_ids
            else {}
        )

        # Grouped incoming unread count per client using cursors (bounded to clients with recent messages)
        unread_msg_counts = {}
        candidate_cids = []
        for cid, m_obj in latest_msgs.items():
            cur = cursors.get((InboxMessage.CHANNEL_CLIENT, cid))
            if cur is None or m_obj.created_at > cur:
                candidate_cids.append(cid)
        if candidate_cids:
            # Fetch timestamps + client_id of incoming messages only for clients with activity newer than cursor
            min_cur = min((cursors.get((InboxMessage.CHANNEL_CLIENT, c)) for c in candidate_cids if cursors.get((InboxMessage.CHANNEL_CLIENT, c)) is not None), default=None)
            msg_q = InboxMessage.objects.filter(
                organization=org, channel=InboxMessage.CHANNEL_CLIENT, client_id__in=candidate_cids
            ).exclude(sender=user)
            if min_cur and all(cursors.get((InboxMessage.CHANNEL_CLIENT, c)) is not None for c in candidate_cids):
                msg_q = msg_q.filter(created_at__gt=min_cur)
            for row in msg_q.values("client_id", "created_at"):
                cur = cursors.get((InboxMessage.CHANNEL_CLIENT, row["client_id"]))
                if cur is None or row["created_at"] > cur:
                    unread_msg_counts[row["client_id"]] = unread_msg_counts.get(row["client_id"], 0) + 1

        client_threads = []
        for cl in clients:
            lm = latest_msgs.get(cl.id)
            ln = latest_notifs.get(cl.id)
            lm_dt = lm.created_at if lm else None
            ln_dt = ln.created_at if ln else None
            if lm_dt and (not ln_dt or lm_dt >= ln_dt):
                sender_label = (lm.sender.get_full_name() or lm.sender.username) if lm.sender else "System"
                preview = f"{sender_label}: {lm.body[:75] or lm.attachment_name or 'Attachment'}"
                last_dt = lm_dt
            elif ln:
                preview = ln.title
                last_dt = ln_dt
            else:
                preview = "No updates or messages yet"
                last_dt = None

            client_threads.append({
                "key": f"client:{cl.id}",
                "channel": InboxMessage.CHANNEL_CLIENT,
                "client_id": cl.id,
                "title": cl.client_name,
                "subtitle": cl.company.company_name if cl.company else (cl.email or ""),
                "preview": preview,
                "last_at": last_dt.isoformat() if last_dt else None,
                "unread_count": unread_msg_counts.get(cl.id, 0),
                "pending_approvals": pending_counts.get(cl.id, 0),
            })

        # Order: pending approvals first, then unread, then most recent activity, then alphabetical
        client_threads.sort(
            key=lambda t: (
                0 if t["pending_approvals"] > 0 else 1,
                0 if t["unread_count"] > 0 else 1,
                -(parse_datetime(t["last_at"]).timestamp() if t["last_at"] else 0),
                t["title"].lower(),
            )
        )
        threads.extend(client_threads)

        can_send = (
            user.is_superuser
            or has_permission(user, NOTIFICATIONS, ADD)
            or has_permission(user, NOTIFICATIONS, EDIT)
        )
        return Response({"threads": threads, "can_send": can_send})

    @action(detail=False, methods=["get"], url_path="thread-feed")
    def thread_feed(self, request):
        """Merged chronological timeline of System Events + 2-Way Chat for one thread.
        Supports ?since=<iso> for ultra-light incremental polling."""
        user = request.user
        org = getattr(request, "organization", None)
        now_iso = timezone.now().isoformat().replace("+00:00", "Z")
        if not org:
            return Response({"timeline": [], "server_time": now_iso})

        is_portal = getattr(user, "is_portal_client", False)
        channel = request.query_params.get("channel") or InboxMessage.CHANNEL_CLIENT
        since = (request.query_params.get("since") or "").strip()
        since_dt = (parse_datetime(since) or parse_datetime(since.replace(" ", "+"))) if since else None
        if since_dt and timezone.is_naive(since_dt):
            since_dt = timezone.make_aware(since_dt)
        silent = request.query_params.get("silent") == "1"

        client = None
        if channel == InboxMessage.CHANNEL_TEAM:
            if is_portal:
                raise PermissionDenied("Client portal users cannot access internal team chat.")
        else:
            channel = InboxMessage.CHANNEL_CLIENT
            if is_portal:
                client = getattr(user, "linked_client", None)
                if not client:
                    return Response({"timeline": [], "server_time": now_iso})
            else:
                cid = request.query_params.get("client_id")
                if not cid:
                    return Response({"detail": "client_id is required for client threads."}, status=400)
                client = Client.objects.filter(id=cid, organization=org).first()
                if not client:
                    return Response({"detail": "Client not found."}, status=404)

        msg_qs = InboxMessage.objects.filter(
            organization=org, channel=channel, client=client
        ).select_related("sender", "sender__role", "order", "quotation", "client")
        if since_dt:
            msg_qs = msg_qs.filter(created_at__gt=since_dt)
        else:
            msg_qs = msg_qs.order_by("-created_at")[:120]

        messages_list = list(msg_qs)
        if not since_dt:
            messages_list.reverse()

        notif_items = []
        if channel == InboxMessage.CHANNEL_CLIENT and client:
            if is_portal:
                n_qs = self._base_queryset_for_user(user, org)
            else:
                # For staff viewing a client's unified WhatsApp timeline, show one clean event stream:
                # client-facing lifecycle alerts + staff-only action/quote alerts without duplicate copies
                n_qs = (
                    Notification.objects.filter(organization=org)
                    .filter(Q(client=client) | Q(order__client=client) | Q(quotation__client=client))
                    .filter(
                        Q(audience__in=[Notification.AUDIENCE_CLIENT, Notification.AUDIENCE_ALL])
                        | Q(
                            event_type__in=[
                                Notification.CLIENT_ORDER_REQUESTED,
                                Notification.QUOTATION_ACCEPTED,
                                Notification.QUOTATION_REVISION,
                                Notification.QUOTATION_REJECTED,
                            ]
                        )
                    )
                    .select_related("order__client", "client", "quotation__client")
                    .prefetch_related(
                        Prefetch("reads", queryset=NotificationRead.objects.filter(user=user), to_attr="my_reads")
                    )
                )
            if since_dt:
                n_qs = n_qs.filter(created_at__gt=since_dt)
            else:
                n_qs = n_qs.order_by("-created_at")[:80]
            notif_items = list(n_qs)

        timeline = []
        for n in notif_items:
            ser_n = NotificationSerializer(n, context={"request": request}).data
            timeline.append({
                "uid": f"notif-{n.id}",
                "kind": "system",
                "created_at": n.created_at.isoformat(),
                "notification": ser_n,
            })

        for m in messages_list:
            ser_m = InboxMessageSerializer(m, context={"request": request}).data
            timeline.append({
                "uid": f"msg-{m.id}",
                "kind": "message",
                "created_at": m.created_at.isoformat(),
                "message": ser_m,
            })

        timeline.sort(key=lambda item: item["created_at"])

        if not silent:
            InboxReadCursor.objects.update_or_create(
                user=user,
                organization=org,
                channel=channel,
                client=client,
                defaults={"last_read_at": timezone.now()},
            )

        context_tags = None
        if not since_dt and channel == InboxMessage.CHANNEL_CLIENT and client:
            orders_ctx = list(
                Order.objects.filter(organization=org, client=client)
                .order_by("-id")[:20]
                .values("id", "order_no", "project_title")
            )
            quotes_ctx = list(
                Quotation.objects.filter(organization=org, client=client)
                .order_by("-id")[:20]
                .values("id", "quotation_no", "subject")
            )
            context_tags = {"orders": orders_ctx, "quotations": quotes_ctx}

        return Response({
            "timeline": timeline,
            "server_time": timezone.now().isoformat().replace("+00:00", "Z"),
            "context_tags": context_tags,
        })

    @action(
        detail=False,
        methods=["post"],
        url_path="send-message",
        parser_classes=[MultiPartParser, FormParser, JSONParser],
    )
    def send_message(self, request):
        user = request.user
        org = getattr(request, "organization", None)
        if not org:
            return Response({"detail": "Organization required."}, status=400)

        is_portal = getattr(user, "is_portal_client", False)
        channel = request.data.get("channel") or InboxMessage.CHANNEL_CLIENT

        if channel == InboxMessage.CHANNEL_TEAM:
            if is_portal:
                raise PermissionDenied("Client portal users cannot post in internal team chat.")
            client = None
        else:
            channel = InboxMessage.CHANNEL_CLIENT
            if is_portal:
                client = getattr(user, "linked_client", None)
                if not client:
                    raise PermissionDenied("Portal account must be linked to a client profile.")
            else:
                cid = request.data.get("client") or request.data.get("client_id")
                if not cid:
                    return Response({"detail": "Please select a client thread."}, status=400)
                client = Client.objects.filter(id=cid, organization=org).first()
                if not client:
                    return Response({"detail": "Client not found in active organization."}, status=404)

        body = (request.data.get("body") or "").strip()
        attachment = request.FILES.get("attachment")
        if not body and not attachment:
            return Response({"detail": "Message text or attachment is required."}, status=400)

        order_obj = None
        order_id = request.data.get("order")
        if order_id not in (None, "", "null"):
            order_obj = Order.objects.filter(id=order_id, organization=org).first()
            if not order_obj or (client and order_obj.client_id != client.id):
                return Response({"detail": "Invalid order reference for this thread."}, status=400)

        quotation_obj = None
        quotation_id = request.data.get("quotation")
        if quotation_id not in (None, "", "null"):
            quotation_obj = Quotation.objects.filter(id=quotation_id, organization=org).first()
            if not quotation_obj or (client and quotation_obj.client_id != client.id):
                return Response({"detail": "Invalid quotation reference for this thread."}, status=400)

        msg = InboxMessage.objects.create(
            organization=org,
            channel=channel,
            client=client,
            sender=user,
            order=order_obj,
            quotation=quotation_obj,
            body=body,
            attachment=attachment,
            attachment_name=attachment.name if attachment else "",
        )

        InboxReadCursor.objects.update_or_create(
            user=user,
            organization=org,
            channel=channel,
            client=client,
            defaults={"last_read_at": msg.created_at},
        )

        return Response(InboxMessageSerializer(msg, context={"request": request}).data, status=201)

    @action(detail=False, methods=["post"], url_path="mark-thread-read")
    def mark_thread_read(self, request):
        user = request.user
        org = getattr(request, "organization", None)
        if not org:
            return Response({"ok": True})
        channel = request.data.get("channel") or InboxMessage.CHANNEL_CLIENT
        client = None
        if channel == InboxMessage.CHANNEL_CLIENT:
            if getattr(user, "is_portal_client", False):
                client = getattr(user, "linked_client", None)
            else:
                cid = request.data.get("client_id")
                client = Client.objects.filter(id=cid, organization=org).first() if cid else None
        now = timezone.now()
        InboxReadCursor.objects.update_or_create(
            user=user,
            organization=org,
            channel=channel,
            client=client,
            defaults={"last_read_at": now},
        )
        return Response({"ok": True})
