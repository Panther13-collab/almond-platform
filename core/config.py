import os
from dotenv import load_dotenv

# Load .env file from project root (explicit path relative to config.py)
env_path = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), ".env")
load_dotenv(dotenv_path=env_path, override=True)

class Config:
    # Environment
    ENV = (os.getenv("ENV") or os.getenv("ENVIRONMENT") or "development").strip().lower()
    IS_PRODUCTION = (ENV == "production") or (os.getenv("RENDER", "").strip().lower() == "true")
    PORT = int(os.getenv("PORT", 8000))

    # Pricing
    PRICE_INR = int(os.getenv("ALMOND_PRICE_INR", 699))
    PRICE_USD = float(os.getenv("ALMOND_PRICE_USD", 19.99))
    PRICE_EUR = float(os.getenv("ALMOND_PRICE_EUR", 18.99))
    PRICE_GBP = float(os.getenv("ALMOND_PRICE_GBP", 15.99))
    VIP_PRICE_INR = int(os.getenv("ALMOND_VIP_PRICE_INR", 699))
    VIP_PRICE_USD = float(os.getenv("ALMOND_VIP_PRICE_USD", 19.99))
    VIP_PRICE_EUR = float(os.getenv("ALMOND_VIP_PRICE_EUR", 18.99))
    VIP_PRICE_GBP = float(os.getenv("ALMOND_VIP_PRICE_GBP", 15.99))
    VIP_TEST_PRICE_INR = VIP_PRICE_INR

    VIP_TIERS = {
        "1m": {
            "id": "1m",
            "name": "1-Month Pro Plan",
            "tag": "Standard Pro",
            "duration_days": 30,
            "duration_seconds": 30 * 86400,
            "plan_code": "vip_pass_30d",
            "INR": 699,
            "USD": 19.99,
            "EUR": 18.99,
            "GBP": 15.99,
        },
        "3m": {
            "id": "3m",
            "name": "3-Month Pro Sprint",
            "tag": "Career Sprint",
            "duration_days": 90,
            "duration_seconds": 90 * 86400,
            "plan_code": "vip_pass_90d",
            "INR": 1799,
            "USD": 49.99,
            "EUR": 46.99,
            "GBP": 39.99,
        },
        "6m": {
            "id": "6m",
            "name": "6-Month Pro Dominance",
            "tag": "Career Dominance",
            "duration_days": 180,
            "duration_seconds": 180 * 86400,
            "plan_code": "vip_pass_180d",
            "INR": 2999,
            "USD": 79.99,
            "EUR": 74.99,
            "GBP": 64.99,
        }
    }

    # Supabase (Auth & Postgres Database)
    SUPABASE_URL = os.getenv("SUPABASE_URL", "").strip()
    SUPABASE_ANON_KEY = os.getenv("SUPABASE_ANON_KEY", "").strip()
    SUPABASE_SERVICE_ROLE_KEY = os.getenv("SUPABASE_SERVICE_ROLE_KEY", "").strip()

    # Razorpay (India & International Payments)
    RAZORPAY_KEY_ID = os.getenv("RAZORPAY_KEY_ID", "rzp_test_placeholder").strip()
    RAZORPAY_KEY_SECRET = os.getenv("RAZORPAY_KEY_SECRET", "test_secret_placeholder").strip()
    RAZORPAY_WEBHOOK_SECRET = os.getenv("RAZORPAY_WEBHOOK_SECRET", "").strip()

    # Stripe (Optional Global Credit Card Gateway)
    STRIPE_PUBLIC_KEY = os.getenv("STRIPE_PUBLIC_KEY", "").strip()
    STRIPE_SECRET_KEY = os.getenv("STRIPE_SECRET_KEY", "").strip()

    # Google OAuth 2.0 Credentials (Google Cloud Console Web Client)
    GOOGLE_CLIENT_ID = os.getenv("GOOGLE_CLIENT_ID", "").strip()
    GOOGLE_CLIENT_SECRET = os.getenv("GOOGLE_CLIENT_SECRET", "").strip()

    # Outbound Transactional Email (SMTP - Gmail, Resend, Brevo, SendGrid, Amazon SES)
    SMTP_HOST = os.getenv("SMTP_HOST", "").strip()
    SMTP_PORT = int(os.getenv("SMTP_PORT", 587))
    SMTP_USER = os.getenv("SMTP_USER", "").strip()
    SMTP_PASS = os.getenv("SMTP_PASS", "").strip()
    SMTP_FROM = os.getenv("SMTP_FROM", "").strip() or f"Almond Jobs <{os.getenv('SMTP_USER', 'almondjobs.official@gmail.com')}>"

    # Telemetry & Admin Key
    ADMIN_SECRET_KEY = os.getenv("ALMOND_ADMIN_KEY", "almond2026").strip()
    GA_MEASUREMENT_ID = os.getenv("GA_MEASUREMENT_ID", "").strip()
    META_PIXEL_ID = os.getenv("META_PIXEL_ID", "").strip()

    @classmethod
    def is_supabase_configured(cls) -> bool:
        return bool(cls.SUPABASE_URL and cls.SUPABASE_ANON_KEY)

    @classmethod
    def is_razorpay_configured(cls) -> bool:
        return bool(
            cls.RAZORPAY_KEY_ID
            and not cls.RAZORPAY_KEY_ID.startswith("rzp_test_placeholder")
            and cls.RAZORPAY_KEY_SECRET
            and cls.RAZORPAY_KEY_SECRET != "test_secret_placeholder"
        )

    @classmethod
    def is_smtp_configured(cls) -> bool:
        return bool(cls.SMTP_HOST and cls.SMTP_USER and cls.SMTP_PASS)

    @classmethod
    def is_google_auth_configured(cls) -> bool:
        return bool(cls.GOOGLE_CLIENT_ID)
