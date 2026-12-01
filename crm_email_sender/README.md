# MEEWA Industries – Automated Email Sender

High-deliverability, fully responsive bulk and direct email dispatch engine for **MEEWA Industries** packaging campaigns.

---

## 📁 Project Structure

```
d:/SLA/MEEWA_INDUSTRIES/meewa_email_sender/
├── .env                          # SMTP credentials and sender configuration
├── meewa-email-template.html      # Responsive HTML email template (Desktop & Mobile)
├── send_email.py                 # Complete Python email dispatch engine
└── README.md                     # Documentation and usage guide
```

---

## ⚙️ Configuration (`.env`)

Your credentials in [`.env`](file:///d:/SLA/MEEWA_INDUSTRIES/meewa_email_sender/.env):

```env
# SENDER / DISPLAY IDENTITY (What recipients see in From and Reply-To)
SENDER_EMAIL="sales@meewaindustries.com"
SENDER_NAME="MEEWA Industries Private Ltd"
REPLY_TO="sales@meewaindustries.com"
CC_EMAIL="sales@meewaindustries.com"

# SMTP AUTHENTICATION (Office 365 Main Account Credentials)
# Microsoft 365 requires authenticating with the licensed user account
SMTP_USER="mayur@meewaindustries.com"
MAIN_EMAIL="mayur@meewaindustries.com"
SMTP_PASSWORD="nwgnsctlpnfqlrsy"
SMTP_HOST="smtp.office365.com"
SMTP_PORT=587

# EMAIL SUBJECT & DISPATCH SETTINGS
EMAIL_SUBJECT="MEEWA Industries Private Ltd | Premium Certified Food-Grade Packaging & Custom OEM Solutions"
DELAY_BETWEEN_EMAILS=2.0
```

---

## 🚀 How to Run

### 1. Verify Configuration & Credentials (Dry Run)
Validates template loading, image URLs, and SMTP authentication without sending any emails:
```bash
python send_email.py --dry-run
```

### 2. Send a Safe Test Email
Dispatches a single test email directly to the sender inbox (`mayur@meewaindustries.com`) so you can preview it on your own phone and desktop:
```bash
python send_email.py --test --no-cc
```

### 3. Send to a Specific Recipient
```bash
python send_email.py --to client@example.com
```

### 4. Send to Multiple Recipients
```bash
python send_email.py --to lead1@example.com lead2@example.com lead3@example.com
```

### 5. Send with an Attachment (e.g. Catalog PDF)
If you have a PDF brochure or catalog to attach:
```bash
python send_email.py --to client@example.com --attach "MEEWA_Catalog_2026.pdf"
```

### 6. Send Bulk Emails from a File (`.txt` or `.csv`)
Create a file (e.g. `recipients.csv` or `leads.txt`) with email addresses (one per line or comma-separated), then run:
```bash
python send_email.py --file leads.csv
```
*(To run automatically without interactive confirmation prompt, add `-y` or `--yes`)*:
```bash
python send_email.py --file leads.csv --yes
```

---

## 📱 Mobile & Desktop Responsiveness Details

The template [`meewa-email-template.html`](file:///d:/SLA/MEEWA_INDUSTRIES/meewa_email_sender/meewa-email-template.html) is built with:
- **Responsive Breakpoint**: Media queries up to `600px` covering modern smartphones (iPhone 12/13/14/15/16 Pro Max, Samsung Galaxy S/Ultra, Google Pixel) and tablets.
- **Outlook Desktop Compatibility**: Embedded MSO conditionals (`<!--[if mso]>`) ensuring crisp typography fallback (`Arial, Helvetica, sans-serif`) rather than defaulting to Times New Roman.
- **Dark Mode Protection**: `<meta name="color-scheme" content="light">` and `:root { color-scheme: light; }` preventing forced dark-mode contrast inversions in iOS Mail, Outlook, and Samsung Mail.
- **Dual Format Architecture**: Automatically generates a clean, matching `text/plain` fallback alongside the rich HTML body (`multipart/alternative`), ensuring optimal spam filter scores (SpamAssassin, Barracuda, Office 365, Google Workspace).
- **Anti-Throttling Engine**: 2-second delay between dispatches preventing Office 365 Exchange throttling or spam rate-limits.
