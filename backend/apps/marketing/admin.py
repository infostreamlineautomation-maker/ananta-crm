from django.contrib import admin

from .models import (
    AutomationExecutionLog,
    AutomationRule,
    CampaignRecipient,
    CampaignTrackedLink,
    EmailTemplate,
    EmailTrackingEvent,
    MarketingCampaign,
    MarketingLead,
    MarketingSuppression,
)

admin.site.register(EmailTemplate)
admin.site.register(MarketingCampaign)
admin.site.register(CampaignRecipient)
admin.site.register(CampaignTrackedLink)
admin.site.register(EmailTrackingEvent)
admin.site.register(MarketingLead)
admin.site.register(MarketingSuppression)
admin.site.register(AutomationRule)
admin.site.register(AutomationExecutionLog)
