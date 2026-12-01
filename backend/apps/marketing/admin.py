from django.contrib import admin

from .models import CampaignRecipient, EmailTemplate, MarketingCampaign, MarketingLead, MarketingSuppression

admin.site.register(EmailTemplate)
admin.site.register(MarketingCampaign)
admin.site.register(CampaignRecipient)
admin.site.register(MarketingLead)
admin.site.register(MarketingSuppression)
