from django.urls import path
from rest_framework.routers import DefaultRouter

from . import tracking_views, views

router = DefaultRouter()
router.register("marketing/templates", views.EmailTemplateViewSet, basename="marketing-template")
router.register("marketing/campaigns", views.MarketingCampaignViewSet, basename="marketing-campaign")
router.register("marketing/leads", views.MarketingLeadViewSet, basename="marketing-lead")
router.register("marketing/lead-groups", views.MarketingLeadGroupViewSet, basename="marketing-lead-group")
router.register("marketing/suppressions", views.MarketingSuppressionViewSet, basename="marketing-suppression")
router.register("marketing/domain-blocks", views.MarketingDomainBlockViewSet, basename="marketing-domain-block")
router.register("marketing/automations", views.AutomationRuleViewSet, basename="marketing-automation")

urlpatterns = [
    path("marketing/workspace/", views.MarketingWorkspaceView.as_view(), name="marketing-workspace"),
    path("marketing/dashboard/", views.MarketingDashboardView.as_view(), name="marketing-dashboard"),
    path("marketing/t/o/<uuid:token>.gif", tracking_views.track_open_pixel, name="marketing-track-open"),
    path("marketing/t/c/<uuid:link_token>/", tracking_views.track_click_redirect, name="marketing-track-click"),
    path("marketing/t/u/<uuid:token>/", tracking_views.track_unsubscribe, name="marketing-track-unsubscribe"),
    path("marketing/webhooks/whatsapp/<slug:org_slug>/", views.whatsapp_webhook_view, name="marketing-whatsapp-webhook"),
    path("marketing/cron-tick/", views.cron_tick_view, name="marketing-cron-tick"),
    *router.urls,
]
