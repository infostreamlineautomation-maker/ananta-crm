"""
MEEWA Industries - Automated & Responsive Email Sender
======================================================
Sends high-deliverability, fully responsive HTML emails using
meewa-email-template.html with credentials loaded from .env.

Features:
- Outlook, Apple Mail, Gmail (Desktop & Mobile) compatibility.
- RFC 2046 compliant multipart/alternative + mixed structure.
- Auto-generated plain text fallback for spam filter compliance.
- Safe SMTP authentication (handles Office 365, TLS, whitespace sanitization).
- Individual sending per recipient with error isolation.
- Rate limiting / anti-throttling delay between dispatches.
- CLI flags: --test, --dry-run, --to, --file, --attach, --subject, --yes.
"""

import os
import sys
import time
import argparse
import mimetypes
import smtplib
from pathlib import Path
from email.mime.multipart import MIMEMultipart
from email.mime.text import MIMEText
from email.mime.base import MIMEBase
from email import encoders
from email.utils import formatdate, make_msgid, formataddr
from dotenv import load_dotenv
import re

# Base paths
BASE_DIR = Path(__file__).resolve().parent
ENV_PATH = BASE_DIR / ".env"
DEFAULT_TEMPLATE_PATH = BASE_DIR / "meewa-email-template.html"

# Load environment variables
load_dotenv(dotenv_path=ENV_PATH)

# Ensure UTF-8 output encoding for Windows command line / PowerShell
if sys.stdout and hasattr(sys.stdout, "reconfigure"):
    try:
        sys.stdout.reconfigure(encoding="utf-8")
    except Exception:
        pass

# Environment configuration with safe defaults
SENDER_EMAIL = os.getenv("SENDER_EMAIL", "sales@meewaindustries.com").strip()
SENDER_NAME = os.getenv("SENDER_NAME", "MEEWA Industries Private Ltd").strip()
# Authenticated user account for SMTP login (Office 365 main account)
SMTP_USER = os.getenv("SMTP_USER", os.getenv("MAIN_EMAIL", "mayur@meewaindustries.com")).strip()
CC_EMAIL = os.getenv("CC_EMAIL", "").strip()
BCC_EMAIL = os.getenv("BCC_EMAIL", "").strip()
REPLY_TO = os.getenv("REPLY_TO", SENDER_EMAIL).strip()

# Sanitize SMTP password (strip quotes and whitespace)
raw_password = os.getenv("SMTP_PASSWORD", "")
SMTP_PASSWORD = raw_password.strip().strip('"').strip("'")

SMTP_HOST = os.getenv("SMTP_HOST", "smtp.office365.com").strip()
SMTP_PORT = int(os.getenv("SMTP_PORT", 587))

DEFAULT_SUBJECT = os.getenv(
    "EMAIL_SUBJECT",
    "MEEWA Industries Private Ltd | Premium Certified Food-Grade Packaging & Custom OEM Solutions"
).strip()

DEFAULT_DELAY = float(os.getenv("DELAY_BETWEEN_EMAILS", "2.0"))

# Default recipient list (used when no CLI argument or file is provided)
DEFAULT_RECIPIENTS = [
    # Add target recipient emails here, e.g.:
    # "buyer@company.com",
    "info@vimalagro.com",
]


def html_to_plain_text(html: str) -> str:
    """Converts HTML template to a clean, readable plain-text email fallback."""
    # Remove script and style elements
    text = re.sub(r'<style[^>]*>.*?</style>', '', html, flags=re.DOTALL | re.IGNORECASE)
    text = re.sub(r'<script[^>]*>.*?</script>', '', text, flags=re.DOTALL | re.IGNORECASE)
    # Replace link tags with text and URL
    text = re.sub(r'<a\s+[^>]*href=["\']([^"\']+)["\'][^>]*>(.*?)</a>', r'\2 (\1)', text, flags=re.DOTALL | re.IGNORECASE)
    # Replace block level tags with newlines
    text = re.sub(r'</?(tr|p|div|h[1-6]|table|td|br|li)[^>]*>', '\n', text, flags=re.IGNORECASE)
    # Strip remaining HTML tags
    text = re.sub(r'<[^>]+>', '', text)
    # Clean up HTML entities
    text = text.replace('&nbsp;', ' ').replace('&amp;', '&').replace('&bull;', '-').replace('&#10003;', '[v]')
    # Collapse multiple whitespaces and blank lines
    lines = [re.sub(r'[ \t]+', ' ', line).strip() for line in text.splitlines()]
    clean_text = '\n'.join(line for line in lines if line)
    return clean_text


def load_recipients_from_file(file_path: str) -> list[str]:
    """Reads recipients from a text or CSV file, one email per line/column."""
    recipients = []
    path = Path(file_path)
    if not path.is_file():
        raise FileNotFoundError(f"Recipients file not found: {file_path}")

    with open(path, "r", encoding="utf-8") as f:
        for line in f:
            cleaned = line.strip()
            if not cleaned or cleaned.startswith("#"):
                continue
            # Handle CSV comma separation
            parts = [p.strip() for p in cleaned.split(",")]
            for part in parts:
                if "@" in part and "." in part:
                    # Clean any surrounding quotes or brackets
                    email = part.strip('"\'<> ')
                    if email and email not in recipients:
                        recipients.append(email)
    return recipients


def create_email_message(
    recipient: str,
    subject: str,
    html_content: str,
    plain_content: str,
    cc_emails: list[str] = None,
    attachment_paths: list[str] = None
) -> MIMEMultipart:
    """Constructs an RFC 2046 compliant email with mixed/alternative structure."""
    sender_domain = SENDER_EMAIL.split("@")[-1] if "@" in SENDER_EMAIL else "meewaindustries.com"

    # Outer container is multipart/mixed to accommodate body + attachments
    msg = MIMEMultipart("mixed")
    msg["From"] = formataddr((SENDER_NAME, SENDER_EMAIL))
    msg["To"] = recipient
    if cc_emails:
        msg["Cc"] = ", ".join(cc_emails)
    if REPLY_TO:
        msg["Reply-To"] = formataddr((SENDER_NAME, REPLY_TO))
    msg["Subject"] = subject
    msg["Date"] = formatdate(localtime=True)
    msg["Message-ID"] = make_msgid(domain=sender_domain)
    msg["X-Mailer"] = "MEEWA-Packaging-Mailer/2.0"
    msg["MIME-Version"] = "1.0"

    # Inner container is multipart/alternative (plain text + HTML)
    alt_part = MIMEMultipart("alternative")
    alt_part.attach(MIMEText(plain_content, "plain", "utf-8"))
    alt_part.attach(MIMEText(html_content, "html", "utf-8"))
    msg.attach(alt_part)

    # Attachments
    if attachment_paths:
        for attach_path in attachment_paths:
            path = Path(attach_path)
            if not path.is_file():
                print(f"  [!] Warning: Attachment file not found: {attach_path} (skipping)")
                continue

            ctype, encoding = mimetypes.guess_type(str(path))
            if ctype is None or encoding is not None:
                ctype = "application/octet-stream"
            maintype, subtype = ctype.split("/", 1)

            with open(path, "rb") as f:
                part = MIMEBase(maintype, subtype)
                part.set_payload(f.read())
            encoders.encode_base64(part)
            part.add_header("Content-Disposition", "attachment", filename=path.name)
            msg.attach(part)
            print(f"  [+] Attached file: {path.name} ({path.stat().st_size / 1024:.1f} KB)")

    return msg


def send_bulk_emails(
    recipients: list[str],
    subject: str = DEFAULT_SUBJECT,
    template_path: str = str(DEFAULT_TEMPLATE_PATH),
    attachment_paths: list[str] = None,
    cc_enabled: bool = True,
    delay: float = DEFAULT_DELAY,
    dry_run: bool = False
):
    """Sends emails to a list of recipients with rate-limiting and error recovery."""
    print("=" * 68)
    print("           MEEWA INDUSTRIES - EMAIL DISPATCH ENGINE")
    print("=" * 68)
    print(f"From (Sender): {SENDER_NAME} <{SENDER_EMAIL}>")
    print(f"SMTP Login   : {SMTP_USER}")
    print(f"Reply-To     : {REPLY_TO}")
    print(f"SMTP Host    : {SMTP_HOST}:{SMTP_PORT} (STARTTLS)")
    print(f"Subject      : {subject}")
    print(f"Template     : {template_path}")
    print(f"Recipients   : {len(recipients)} target(s)")
    if cc_enabled and CC_EMAIL:
        print(f"CC Recipient : {CC_EMAIL}")
    else:
        print("CC Recipient : (Disabled)")
    if attachment_paths:
        print(f"Attachments  : {', '.join(attachment_paths)}")
    print(f"Delay/Email  : {delay}s")
    print("=" * 68)

    # Validate template existence
    tpl_path = Path(template_path)
    if not tpl_path.is_file():
        print(f"[-] ERROR: Template file not found at: {template_path}")
        return False

    with open(tpl_path, "r", encoding="utf-8") as f:
        html_content = f.read()

    plain_content = html_to_plain_text(html_content)
    print(f"[OK] Template loaded successfully ({len(html_content):,} bytes HTML, {len(plain_content):,} bytes plain-text).")

    # Parse CC recipients
    cc_list = []
    if cc_enabled and CC_EMAIL:
        cc_list = [c.strip() for c in CC_EMAIL.split(",") if c.strip()]

    # Parse BCC recipients
    bcc_list = []
    if BCC_EMAIL:
        bcc_list = [b.strip() for b in BCC_EMAIL.split(",") if b.strip()]

    # Dry-run validation mode
    if dry_run:
        print("\n[DRY RUN MODE] Checking SMTP connection & credentials...")
        try:
            server = smtplib.SMTP(SMTP_HOST, SMTP_PORT, timeout=15)
            server.starttls()
            server.login(SMTP_USER, SMTP_PASSWORD)
            server.quit()
            print(f"[OK] SMTP login successful as {SMTP_USER}!")
            print(f"[OK] Header 'From' will display: \"{SENDER_NAME}\" <{SENDER_EMAIL}>")
            print("[OK] Dry run finished. No emails were sent.")
            return True
        except Exception as e:
            print(f"[-] SMTP Connection/Authentication Failed: {e}")
            return False

    # Connect to SMTP Server
    server = None
    successful = []
    failed = []
    start_time = time.time()

    try:
        print(f"\n[1/3] Connecting to {SMTP_HOST}:{SMTP_PORT}...")
        server = smtplib.SMTP(SMTP_HOST, SMTP_PORT, timeout=25)
        server.starttls()
        print(f"[2/3] Authenticating as {SMTP_USER}...")
        server.login(SMTP_USER, SMTP_PASSWORD)
        print("[OK] Login successful! Starting dispatches...\n")

        total = len(recipients)
        for idx, recipient in enumerate(recipients, start=1):
            print(f"[{idx}/{total}] Dispatching to: {recipient}...")
            try:
                # Build RFC-compliant email message
                msg = create_email_message(
                    recipient=recipient,
                    subject=subject,
                    html_content=html_content,
                    plain_content=plain_content,
                    cc_emails=cc_list,
                    attachment_paths=attachment_paths
                )

                # Combine all envelope recipients (To + CC + BCC)
                envelope_recipients = [recipient] + cc_list + bcc_list

                # Attempt dispatch with SENDER_EMAIL envelope, fallback to SMTP_USER if server enforces strict envelope
                try:
                    server.sendmail(SENDER_EMAIL, envelope_recipients, msg.as_string())
                except smtplib.SMTPResponseException as send_err:
                    if send_err.smtp_code in (550, 554, 535) and SENDER_EMAIL != SMTP_USER:
                        print(f"      [*] Notice: Retrying with envelope {SMTP_USER} (From header remains {SENDER_EMAIL})...")
                        server.sendmail(SMTP_USER, envelope_recipients, msg.as_string())
                    else:
                        raise

                successful.append(recipient)
                print(f"      [OK] Delivered to {recipient}")

                # Rate limiting delay (except after last email)
                if idx < total and delay > 0:
                    time.sleep(delay)

            except smtplib.SMTPServerDisconnected:
                print("      [!] Connection lost. Attempting reconnect...")
                try:
                    server = smtplib.SMTP(SMTP_HOST, SMTP_PORT, timeout=25)
                    server.starttls()
                    server.login(SMTP_USER, SMTP_PASSWORD)
                    # Retry current recipient
                    try:
                        server.sendmail(SENDER_EMAIL, envelope_recipients, msg.as_string())
                    except smtplib.SMTPResponseException:
                        server.sendmail(SMTP_USER, envelope_recipients, msg.as_string())
                    successful.append(recipient)
                    print(f"      [OK] Delivered after reconnect: {recipient}")
                except Exception as retry_err:
                    print(f"      [-] Failed on retry: {recipient} -> {retry_err}")
                    failed.append((recipient, str(retry_err)))

            except Exception as item_err:
                print(f"      [-] FAILED to send to {recipient}: {item_err}")
                failed.append((recipient, str(item_err)))

    except Exception as fatal_err:
        print(f"\n[-] Fatal SMTP error encountered: {fatal_err}")
    finally:
        if server:
            try:
                server.quit()
            except Exception:
                pass

    elapsed = time.time() - start_time
    print("\n" + "=" * 68)
    print("                    DISPATCH SUMMARY REPORT")
    print("=" * 68)
    print(f"Total Targets : {len(recipients)}")
    print(f"Successful    : {len(successful)}")
    print(f"Failed        : {len(failed)}")
    print(f"Elapsed Time  : {elapsed:.2f} seconds")

    if failed:
        print("\nFailed Recipients Details:")
        for rec, reason in failed:
            print(f" - {rec}: {reason}")
    print("=" * 68)

    return len(failed) == 0


def main():
    parser = argparse.ArgumentParser(
        description="MEEWA Industries - Professional Email Sender",
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog="""
Examples:
  # 1. Send test email to sender's own inbox (safe verification)
  python send_email.py --test

  # 2. Dry run (verify SMTP login and template without sending)
  python send_email.py --dry-run

  # 3. Send to a specific client
  python send_email.py --to client@example.com

  # 4. Send with attachment (e.g. Catalog PDF)
  python send_email.py --to client@example.com --attach "catalog.pdf"

  # 5. Send to multiple leads from a file
  python send_email.py --file leads.csv --yes
"""
    )
    parser.add_argument("--to", nargs="+", help="One or more target recipient email addresses")
    parser.add_argument("--file", help="Path to text or CSV file with recipient email addresses")
    parser.add_argument("--subject", default=DEFAULT_SUBJECT, help="Email subject line")
    parser.add_argument("--template", default=str(DEFAULT_TEMPLATE_PATH), help="Path to HTML template file")
    parser.add_argument("--attach", nargs="+", help="One or more file paths to attach")
    parser.add_argument("--test", action="store_true", help="Send a single test email to verify layout and delivery")
    parser.add_argument("--dry-run", action="store_true", help="Verify SMTP login & template without sending emails")
    parser.add_argument("--no-cc", action="store_true", help="Disable CC (useful for test runs)")
    parser.add_argument("--delay", type=float, default=DEFAULT_DELAY, help="Delay in seconds between emails (default: 2.0)")
    parser.add_argument("--yes", "-y", action="store_true", help="Skip confirmation prompt")

    args = parser.parse_args()

    # Determine recipients
    recipients = []
    if args.test:
        test_target = args.to[0] if args.to else SMTP_USER
        recipients = [test_target]
        print(f"[*] Running in TEST MODE -> Target: {test_target} (Sender: {SENDER_EMAIL})")
    elif args.to:
        recipients = args.to
    elif args.file:
        try:
            recipients = load_recipients_from_file(args.file)
        except Exception as e:
            print(f"[-] Error loading file: {e}")
            sys.exit(1)
    else:
        recipients = DEFAULT_RECIPIENTS

    if not recipients and not args.dry_run:
        print("[-] No recipients specified! Please specify --to, --file, or update DEFAULT_RECIPIENTS in send_email.py.")
        sys.exit(1)

    # User confirmation safeguard for live multi-send unless --yes or --test or --dry-run is provided
    if not (args.yes or args.test or args.dry_run):
        print(f"\nYou are about to send emails to {len(recipients)} recipient(s):")
        for r in recipients[:5]:
            print(f"  • {r}")
        if len(recipients) > 5:
            print(f"  ... and {len(recipients) - 5} more.")
        confirm = input("\nProceed with dispatch? (y/N): ").strip().lower()
        if confirm not in ("y", "yes"):
            print("Operation cancelled by user.")
            sys.exit(0)

    # Execute
    success = send_bulk_emails(
        recipients=recipients,
        subject=args.subject,
        template_path=args.template,
        attachment_paths=args.attach,
        cc_enabled=not args.no_cc,
        delay=args.delay,
        dry_run=args.dry_run
    )

    sys.exit(0 if success else 1)


if __name__ == "__main__":
    main()
