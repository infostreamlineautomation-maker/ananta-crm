from django.urls import path
from rest_framework.routers import DefaultRouter

from . import views

router = DefaultRouter()
router.register("marketing/templates", views.EmailTemplateViewSet, basename="marketing-template")
router.register("marketing/campaigns", views.MarketingCampaignViewSet, basename="marketing-campaign")
router.register("marketing/leads", views.MarketingLeadViewSet, basename="marketing-lead")
router.register("marketing/suppressions", views.MarketingSuppressionViewSet, basename="marketing-suppression")

urlpatterns = [
    path("marketing/workspace/", views.MarketingWorkspaceView.as_view(), name="marketing-workspace"),
    *router.urls,
]
