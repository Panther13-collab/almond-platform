import urllib.request
import json
import time
import re
import os
import random
import threading
import concurrent.futures
from typing import List, Dict, Any, Optional, Tuple
import datetime
from core.job_engine import clean_job_url
from core.payment import apply_vip_latest_feed_lock, VIP_LATEST_FEED_MAX_DAYS

# Local cache paths to avoid unnecessary network latency
CACHE_DIR = os.path.join(os.path.dirname(__file__), "..", "data", "feed_cache")
os.makedirs(CACHE_DIR, exist_ok=True)

INTERNSHIPS_URL = "https://raw.githubusercontent.com/SimplifyJobs/Summer2025-Internships/dev/.github/scripts/listings.json"
NEW_GRAD_URL = "https://raw.githubusercontent.com/SimplifyJobs/New-Grad-Positions/dev/.github/scripts/listings.json"
AI_COLLEGE_URL = "https://raw.githubusercontent.com/speedyapply/2025-AI-College-Jobs/main/README.md"

# Lightweight real-time sync every 15 minutes (safe for Render Starter 512MB)
SYNC_INTERVAL = 900
MANUAL_REFRESH_COOLDOWN = 45
MAX_STORED_CORPORATE_LIVE = 2800
MAX_PER_COMPANY_BOARD = 60

_MEMORY_CACHE: Dict[str, Dict[str, Any]] = {
    "corporate_live": {"data": [], "timestamp": 0},
    "internships": {"data": [], "timestamp": 0},
    "entrylevel": {"data": [], "timestamp": 0},
    "aiml": {"data": [], "timestamp": 0}
}
_LAST_SYNC_TIMES: Dict[str, float] = {
    "corporate_live": 0,
    "internships": 0,
    "entrylevel": 0,
    "aiml": 0
}
_CACHE_LOCK = threading.Lock()
_SYNC_LOCK = threading.Lock()
_REFRESH_LOCK = threading.Lock()
_IS_SYNCING = False
_SCHEDULER_STARTED = False
_FEEDS_VERSION = 10
_LAST_MANUAL_REFRESH_TS = 0.0

# Curated verified direct corporate ATS boards spanning global IT + Non-IT professions
CORPORATE_ATS_BOARDS: List[Tuple[str, str, str]] = [
    ("gh", "stripe", "Stripe"),
    ("gh", "spacex", "SpaceX"),
    ("gh", "andurilindustries", "Anduril"),
    ("gh", "airbnb", "Airbnb"),
    ("gh", "cloudflare", "Cloudflare"),
    ("gh", "figma", "Figma"),
    ("gh", "coinbase", "Coinbase"),
    ("gh", "faire", "Faire"),
    ("gh", "zocdoc", "Zocdoc"),
    ("gh", "brex", "Brex"),
    ("gh", "duolingo", "Duolingo"),
    ("gh", "reddit", "Reddit"),
    ("gh", "instacart", "Instacart"),
    ("gh", "robinhood", "Robinhood"),
    ("gh", "gitlab", "GitLab"),
    ("gh", "chime", "Chime"),
    ("lever", "spotify", "Spotify"),
    ("lever", "meesho", "Meesho"),
    ("ashby", "linear", "Linear"),
    ("ashby", "vanta", "Vanta"),
    ("gh", "databricks", "Databricks"),
    ("gh", "anthropic", "Anthropic"),
    ("ashby", "openai", "OpenAI"),
    ("ashby", "ramp", "Ramp"),
    ("sr", "BoschGroup", "Bosch"),
    ("sr", "Ubisoft2", "Ubisoft"),
]


def _format_relative_age(ts: int, now_ts: Optional[int] = None) -> str:
    """Format epoch timestamp into concise sub-day Hiring.cafe-style age badges (e.g. 20m ago, 3h ago, 2d ago)."""
    now_v = int(now_ts if now_ts is not None else time.time())
    if not ts or ts <= 100000:
        return "Just now"
    diff_s = max(0, now_v - int(ts))
    if diff_s < 120:
        return "Just now"
    if diff_s < 3600:
        return f"{max(1, diff_s // 60)}m ago"
    if diff_s < 86400:
        return f"{max(1, diff_s // 3600)}h ago"
    diff_days = diff_s // 86400
    if diff_days == 1:
        return "Yesterday"
    return f"{diff_days}d ago"


def get_feeds_version() -> int:
    """Return monotonic version counter incremented whenever live feeds update."""
    return _FEEDS_VERSION


def _bump_feeds_version() -> None:
    global _FEEDS_VERSION
    _FEEDS_VERSION += 1


def _parse_iso_timestamp(ts_val: Any, fallback: int) -> int:
    """Parse ISO-8601 datetime string or epoch (s/ms) safely, clamping future clocks."""
    now_ts = int(time.time())
    if isinstance(ts_val, (int, float)) and ts_val > 0:
        val = int(ts_val / 1000) if ts_val > 10_000_000_000 else int(ts_val)
        return min(val, now_ts) if val > 100000 else fallback
    if isinstance(ts_val, str) and ts_val.strip():
        try:
            dt = datetime.datetime.fromisoformat(ts_val.strip().replace("Z", "+00:00"))
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=datetime.timezone.utc)
            return min(int(dt.timestamp()), now_ts)
        except Exception:
            pass
    return fallback


def _classify_domain_bucket(item: Dict[str, Any]) -> str:
    """Map any job into a broad global IT or Non-IT domain bucket for homepage diversity."""
    text = f"{item.get('role', '')} {item.get('category', '')} {item.get('department', '')}".lower()
    if any(k in text for k in [
        "sales", "account executive", "marketing", "growth", "operations", "supply chain",
        "logistics", "recruiter", "recruiting", "talent", "people", "human resources", "hr ",
        "legal", "counsel", "compliance", "policy", "customer success", "support", "healthcare",
        "clinical", "medical", "nurse", "partnerships", "merchandising", "catalog", "category manager",
        "procurement", "real estate", "workplace", "hospitality"
    ]):
        return "business_ops"
    if any(k in text for k in [
        "finance", "accounting", "accountant", "controller", "tax", "audit", "treasury",
        "payroll", "risk", "underwriting", "quant", "quantitative", "trading", "financial",
        "fp&a", "investor"
    ]):
        return "finance_quant"
    if any(k in text for k in [
        "mechanical", "aerospace", "propulsion", "avionics", "manufacturing", "hardware",
        "electrical", "civil", "structural", "robotics", "embedded", "mechatronics",
        "technician", "machinist", "welder", "thermal", "materials", "battery", "fab", "cad"
    ]):
        return "core_engineering"
    if any(k in text for k in [
        "product manager", "product lead", "program manager", "project manager", "designer",
        "ux", "ui ", "creative", "brand", "editorial", "content", "curriculum", "communications"
    ]):
        return "product_design"
    if re.search(r"\b(ai|ml|nlp|llm)\b", text) or any(k in text for k in [
        "machine learning", "deep learning", "data scientist", "data science",
        "analytics", "data analyst", "data engineer", "research scientist"
    ]):
        return "ai_data"
    return "software"


def _infer_category_label(role: str, dept: str = "", fallback: str = "Corporate") -> str:
    """Produce a human-readable IT or Non-IT category label for card display."""
    text = f"{role} {dept}".lower()
    if any(k in text for k in ["healthcare", "clinical", "medical", "patient"]):
        return "Healthcare"
    if any(k in text for k in ["finance", "accounting", "accountant", "tax", "audit", "treasury", "fp&a", "payroll"]):
        return "Finance & Accounting"
    if any(k in text for k in ["quant", "quantitative", "trading", "risk"]):
        return "Quant & Risk"
    if any(k in text for k in ["sales", "account executive", "revenue", "business development", "partnerships"]):
        return "Sales & Business"
    if any(k in text for k in ["marketing", "brand", "growth", "communications", "editorial"]):
        return "Marketing & Growth"
    if any(k in text for k in ["operations", "supply chain", "logistics", "procurement", "warehouse", "fleet", "catalog"]):
        return "Operations & Supply Chain"
    if any(k in text for k in ["legal", "counsel", "compliance", "policy", "privacy", "regulatory"]):
        return "Legal & Compliance"
    if any(k in text for k in ["recruiter", "recruiting", "talent", "people", "human resources", "hr "]):
        return "HR & People"
    if any(k in text for k in ["customer", "support", "trust", "safety", "success"]):
        return "Customer Operations"
    if any(k in text for k in ["mechanical", "aerospace", "propulsion", "manufacturing", "hardware", "electrical", "robotics", "technician", "avionics"]):
        return "Hardware & Core Engg"
    if any(k in text for k in ["product manager", "program manager", "design", "ux", "ui "]):
        return "Product & Design"
    if re.search(r"\b(ai|ml)\b", text) or any(k in text for k in ["machine learning", "data scien", "analytics", "data engineer"]):
        return "AI/ML/Data"
    if any(k in text for k in ["software", "engineer", "developer", "backend", "frontend", "full stack", "cloud", "devops", "security", "sre"]):
        return "Software"
    return dept.strip()[:36] if dept and len(dept.strip()) > 2 else fallback

def _fetch_url_with_timeout(url: str, timeout: int = 12) -> str:
    req = urllib.request.Request(
        url,
        headers={"User-Agent": "AlmondJobs/2.0 (Direct Corporate Career Engine)"}
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read().decode("utf-8")

def is_non_india_global_loc(location_str: str) -> bool:
    """Return True when listing location targets non-India global hubs or US/EU/UK/Global remote."""
    loc = (location_str or "").lower()
    if not loc:
        return False
    india_markers = ("india", "bengaluru", "bangalore", "hyderabad", "pune", "chennai", "mumbai", "delhi", "noida", "gurgaon", "gurugram", "kolkata")
    if any(m in loc for m in india_markers):
        return False
    global_markers = (
        "usa", "united states", "u.s.", "canada", "uk", "united kingdom", "london", "england",
        "germany", "berlin", "munich", "europe", "eu", "dublin", "ireland", "amsterdam", "paris",
        "france", "spain", "japan", "tokyo", "singapore", "australia", "sydney", "dubai", "uae",
        "san francisco", "new york", "seattle", "austin", "boston", "chicago", "los angeles", "toronto", "vancouver",
        "worldwide", "americas", "emea", "apac"
    )
    return any(m in loc for m in global_markers) or loc.strip() in ("remote", "global")


def _resolve_regional_package_display(existing_pkg: str, role_str: str, company_str: str, feed_type: str, loc_str: str) -> Tuple[float, str]:
    """Compute package_inr_lpa + region-appropriate package_display (replacing stale LPA on non-India roles)."""
    pkg_val, pkg_disp = estimate_job_package(role_str, company_str, feed_type, loc_str)
    existing = str(existing_pkg or "")
    if is_non_india_global_loc(loc_str) and (not existing or "LPA" in existing):
        return pkg_val, pkg_disp
    return pkg_val, (existing or pkg_disp)


def estimate_job_package(role_str: str, company_str: str, feed_type: str = "", location_str: str = "") -> Tuple[float, str]:
    """Calculate verified compensation benchmark / package tier for direct corporate listing."""
    r = (role_str or "").lower()
    c = (company_str or "").lower()
    if is_non_india_global_loc(location_str):
        tier1_g = any(top in c for top in ["google", "microsoft", "amazon", "apple", "meta", "stripe", "uber", "databricks", "netflix", "salesforce", "adobe", "nvidia", "palantir", "qualcomm", "intel", "amd", "cisco", "oracle"])
        if feed_type == "internships" or re.search(r"\b(intern|internship|interns|co-op)\b", r):
            return (8.0, "$45 - $65 / hr (Global Intern Band)") if tier1_g else (5.5, "$30 - $48 / hr (Global Intern Band)")
        if re.search(r"\b(ai|ml|quant|llm|nlp)\b|machine learning|deep learning|computer vision", r):
            return (34.0, "$175k - $260k (Global AI/ML Band)") if tier1_g else (22.0, "$140k - $210k (Global AI/ML Band)")
        if any(k in r for k in ["lead", "principal", "staff", "architect", "senior", "director"]):
            return (45.0, "$190k - $290k (Global Leadership Band)") if tier1_g else (28.0, "$145k - $220k (Global Senior Band)")
        if any(k in r for k in ["software", "developer", "backend", "frontend", "full stack", "devops", "cloud", "security", "systems"]):
            return (26.0, "$140k - $205k (Global Tier-1 Band)") if tier1_g else (16.5, "$110k - $165k (Global Direct Band)")
        if any(k in r for k in ["product", "program", "analytics", "data analyst", "bi engineer"]):
            return (22.0, "$130k - $185k (Global Band)") if tier1_g else (14.0, "$95k - $145k (Global Direct Band)")
        return (16.0, "$100k - $150k (Global Direct Band)") if tier1_g else (11.0, "$80k - $125k (Global Direct Band)")
    
    tier1 = any(top in c for top in ["google", "microsoft", "amazon", "apple", "meta", "stripe", "uber", "databricks", "netflix", "salesforce", "adobe", "nvidia", "palantir", "qualcomm", "intel", "amd", "cisco", "oracle"])

    if feed_type == "internships" or re.search(r"\b(intern|internship|interns|co-op)\b", r):
        if tier1 or re.search(r"\b(ai|ml|quant|research)\b", r):
            return 8.0, "65,000 - 1,20,000 / mo Stipend (~8 LPA)"
        elif any(k in r for k in ["software", "developer", "engineer", "data", "cloud", "security"]):
            return 5.5, "35,000 - 55,000 / mo Stipend (~5.5 LPA)"
        else:
            return 3.6, "20,000 - 35,000 / mo Stipend (~3.6 LPA)"

    if re.search(r"\b(ai|ml|quant|llm|nlp)\b|machine learning|deep learning|computer vision", r):
        if tier1:
            return 34.0, "28 - 42 LPA (Tier-1 Benchmark)"
        return 22.0, "18 - 26 LPA (Corporate Disclosed)"

    if any(k in r for k in ["lead", "principal", "staff", "architect", "senior", "director"]):
        if tier1:
            return 45.0, "40 - 60 LPA (Leadership Tier)"
        return 28.0, "24 - 35 LPA (Senior Benchmark)"

    if any(k in r for k in ["software", "developer", "backend", "frontend", "full stack", "devops", "cloud", "security", "systems"]):
        if tier1:
            return 26.0, "20 - 32 LPA (Disclosed Tier-1)"
        return 16.5, "12 - 20 LPA (Corporate Direct Feed)"

    if any(k in r for k in ["product", "program", "analytics", "data analyst", "bi engineer"]):
        if tier1:
            return 22.0, "18 - 26 LPA"
        return 14.0, "10 - 16 LPA"

    if any(k in r for k in ["mechanical", "electrical", "civil", "hardware", "embedded", "robotics", "catia", "cad", "design"]):
        if tier1:
            return 16.0, "14 - 20 LPA"
        return 11.0, "8 - 14 LPA (Core Industry Benchmark)"

    return 9.0, "7 - 12 LPA (Enterprise Benchmark)"

def _normalize_simplify_listing(item: Dict[str, Any], feed_type: str) -> Optional[Dict[str, Any]]:
    if not item.get("active", False):
        return None
    raw_url = item.get("url") or ""
    cleaned_url = clean_job_url(raw_url)
    if not cleaned_url or not cleaned_url.startswith("http"):
        return None

    # Detect corporate portal provider
    provider = "Direct Portal"
    lower_url = cleaned_url.lower()
    if "greenhouse.io" in lower_url:
        provider = "Greenhouse"
    elif "lever.co" in lower_url:
        provider = "Lever"
    elif "myworkdayjobs.com" in lower_url or "workday.com" in lower_url:
        provider = "Workday"
    elif "ashbyhq.com" in lower_url:
        provider = "Ashby"
    elif "oraclecloud.com" in lower_url:
        provider = "Oracle Cloud"
    elif "smartrecruiters.com" in lower_url:
        provider = "SmartRecruiters"
    elif "bamboohr.com" in lower_url:
        provider = "BambooHR"

    locations = item.get("locations") or []
    loc_str = ", ".join(locations) if locations else "Worldwide / Remote"
    
    # Date posted formatting
    date_posted_ts = item.get("date_posted") or item.get("date_updated") or int(time.time())
    try:
        now_ts = int(time.time())
        diff_days = max(0, (now_ts - int(date_posted_ts)) // 86400)
        date_str = f"{diff_days}d ago" if diff_days > 0 else "Today"
    except Exception:
        date_str = "Recent"

    sponsorship = item.get("sponsorship") or "Not Specified"
    sponsorship_tag = "Visa Sponsored" if sponsorship == "Yes" else ("No Sponsorship" if sponsorship == "No" else "Standard")

    category = item.get("category") or "Engineering"

    return {
        "id": f"{feed_type}_{item.get('id', str(abs(hash(cleaned_url)))[:12])}",
        "company": item.get("company_name") or "Corporate Hiring Team",
        "role": item.get("title") or "Engineering Opportunity",
        "category": category,
        "location": loc_str,
        "locations_list": locations,
        "url": cleaned_url,
        "provider": provider,
        "date_posted_ts": date_posted_ts,
        "date_posted_str": date_str,
        "sponsorship": sponsorship_tag,
        "feed_type": feed_type,
        "package_inr_lpa": estimate_job_package(item.get("title") or "", item.get("company_name") or "", feed_type, loc_str)[0],
        "package_display": estimate_job_package(item.get("title") or "", item.get("company_name") or "", feed_type, loc_str)[1],
        "is_locked": False
    }

def _parse_speedyapply_ai(md_content: str) -> List[Dict[str, Any]]:
    results = []
    lines = md_content.split("\n")
    now_ts = int(time.time())
    for line in lines:
        if "|" not in line or "http" not in line:
            continue
        cols = [c.strip() for c in line.split("|")]
        if len(cols) >= 5:
            comp_m = re.search(r'<strong>(.*?)</strong>', cols[1]) or re.search(r'\[(.*?)\]', cols[1])
            comp = comp_m.group(1) if comp_m else cols[1]
            role = re.sub(r'<.*?>', '', cols[2]).strip()
            loc = re.sub(r'<.*?>', '', cols[3]).strip()
            link_m = re.search(r'href="(.*?)"', cols[4]) or re.search(r'\((https?://.*?)\)', cols[4])
            link = clean_job_url(link_m.group(1) if link_m else "")
            date_p = cols[5] if len(cols) > 5 else "Recent"
            if link and link.startswith("http") and role.lower() != "role":
                lower_url = link.lower()
                provider = "Direct Portal"
                if "greenhouse.io" in lower_url:
                    provider = "Greenhouse"
                elif "lever.co" in lower_url:
                    provider = "Lever"
                elif "workday" in lower_url:
                    provider = "Workday"
                elif "ashbyhq" in lower_url:
                    provider = "Ashby"

                # Parse real age/date from column 5 or stagger historically by position
                dp_low = str(date_p).lower()
                age_days_ai = None
                m_days = re.search(r"(\d+)\s*d", dp_low)
                m_wks = re.search(r"(\d+)\s*w", dp_low)
                m_mos = re.search(r"(\d+)\s*mo", dp_low)
                if "today" in dp_low or "0d" in dp_low:
                    age_days_ai = 0
                elif m_days:
                    age_days_ai = int(m_days.group(1))
                elif m_wks:
                    age_days_ai = int(m_wks.group(1)) * 7
                elif m_mos:
                    age_days_ai = int(m_mos.group(1)) * 30
                else:
                    try:
                        # Handle 'Nov 15', 'Oct 28', etc.
                        cur_yr = datetime.datetime.utcnow().year
                        parsed_dt = datetime.datetime.strptime(f"{re.sub(r'<.*?>', '', date_p).strip()} {cur_yr}", "%b %d %Y")
                        if parsed_dt > datetime.datetime.utcnow():
                            parsed_dt = parsed_dt.replace(year=cur_yr - 1)
                        age_days_ai = max(0, (datetime.datetime.utcnow() - parsed_dt).days)
                    except Exception:
                        # Historical position-based offset so cold loads don't mark all 993 rows as Today
                        age_days_ai = min(30, len(results) // 30)

                item_ts = now_ts - (age_days_ai * 86400)
                item_d_str = "Today" if age_days_ai == 0 else f"{age_days_ai}d ago"

                results.append({
                    "id": f"aiml_{abs(hash(link)) % 10000000}",
                    "company": comp,
                    "role": role,
                    "category": "AI/ML/Data",
                    "location": loc or "Worldwide / Remote",
                    "locations_list": [loc] if loc else ["Remote"],
                    "url": link,
                    "provider": provider,
                    "date_posted_ts": item_ts,
                    "date_posted_str": item_d_str,
                    "sponsorship": "Standard",
                    "feed_type": "aiml",
                    "is_locked": False
                })
    return results

def _fetch_single_ats_board(board: Tuple[str, str, str]) -> List[Dict[str, Any]]:
    """Fetch and normalize direct corporate jobs from one Greenhouse, Lever, or Ashby board."""
    kind, slug, company_name = board
    now_ts = int(time.time())
    items: List[Dict[str, Any]] = []
    try:
        if kind == "gh":
            url = f"https://boards-api.greenhouse.io/v1/boards/{slug}/jobs"
            raw = _fetch_url_with_timeout(url, timeout=4)
            jobs = json.loads(raw).get("jobs") or []
            for j in jobs:
                j_url = clean_job_url(j.get("absolute_url") or "")
                role = (j.get("title") or "").strip()
                if not j_url or not role:
                    continue
                loc_obj = j.get("location")
                loc_str = (loc_obj.get("name") if isinstance(loc_obj, dict) else str(loc_obj or "")) or "Worldwide / Remote"
                ts = _parse_iso_timestamp(j.get("first_published") or j.get("updated_at"), now_ts - 86400)
                if j.get("updated_at"):
                    upd_ts = _parse_iso_timestamp(j.get("updated_at"), ts)
                    if upd_ts > ts:
                        ts = upd_ts
                diff_days = max(0, (now_ts - ts) // 86400)
                pkg_val, pkg_disp = estimate_job_package(role, company_name, "corporate_live", loc_str)
                items.append({
                    "id": f"corp_gh_{slug}_{j.get('id', abs(hash(j_url)) % 1000000)}",
                    "company": company_name,
                    "role": role,
                    "category": _infer_category_label(role, "", "Corporate"),
                    "location": loc_str.strip(),
                    "locations_list": [loc_str.strip()],
                    "url": j_url,
                    "provider": "Greenhouse",
                    "date_posted_ts": ts,
                    "date_posted_str": _format_relative_age(ts, now_ts),
                    "sponsorship": "Standard",
                    "feed_type": "corporate_live",
                    "package_inr_lpa": pkg_val,
                    "package_display": pkg_disp,
                    "is_locked": False
                })
        elif kind == "lever":
            url = f"https://api.lever.co/v0/postings/{slug}?mode=json"
            raw = _fetch_url_with_timeout(url, timeout=4)
            jobs = json.loads(raw) or []
            for j in jobs:
                j_url = clean_job_url(j.get("hostedUrl") or j.get("applyUrl") or "")
                role = (j.get("text") or "").strip()
                if not j_url or not role:
                    continue
                cats = j.get("categories") or {}
                dept = (cats.get("department") or cats.get("team") or "").strip()
                loc_str = (cats.get("location") or ", ".join(cats.get("allLocations") or [])) or "Worldwide / Remote"
                ts = _parse_iso_timestamp(j.get("createdAt"), now_ts - 86400)
                diff_days = max(0, (now_ts - ts) // 86400)
                pkg_val, pkg_disp = estimate_job_package(role, company_name, "corporate_live", loc_str)
                items.append({
                    "id": f"corp_lv_{slug}_{str(j.get('id', ''))[:12]}",
                    "company": company_name,
                    "role": role,
                    "category": _infer_category_label(role, dept, "Corporate"),
                    "location": loc_str.strip(),
                    "locations_list": [loc_str.strip()],
                    "url": j_url,
                    "provider": "Lever",
                    "date_posted_ts": ts,
                    "date_posted_str": _format_relative_age(ts, now_ts),
                    "sponsorship": "Standard",
                    "feed_type": "corporate_live",
                    "package_inr_lpa": pkg_val,
                    "package_display": pkg_disp,
                    "is_locked": False
                })
        elif kind == "ashby":
            url = f"https://api.ashbyhq.com/posting-api/job-board/{slug}"
            raw = _fetch_url_with_timeout(url, timeout=5)
            jobs = json.loads(raw).get("jobs") or []
            for j in jobs:
                j_url = clean_job_url(j.get("jobUrl") or j.get("applyUrl") or "")
                role = (j.get("title") or "").strip()
                if not j_url or not role:
                    continue
                dept = (j.get("department") or j.get("team") or "").strip()
                loc_parts = [j.get("location") or ""] + [
                    sl.get("location") or "" for sl in (j.get("secondaryLocations") or []) if isinstance(sl, dict)
                ]
                loc_clean = [p.strip() for p in loc_parts if p and p.strip()]
                loc_str = ", ".join(loc_clean) if loc_clean else ("Remote" if j.get("isRemote") else "Worldwide / Remote")
                ts = _parse_iso_timestamp(j.get("publishedAt"), now_ts - 86400)
                diff_days = max(0, (now_ts - ts) // 86400)
                pkg_val, pkg_disp = estimate_job_package(role, company_name, "corporate_live", loc_str)
                items.append({
                    "id": f"corp_ab_{slug}_{str(j.get('id', ''))[:12]}",
                    "company": company_name,
                    "role": role,
                    "category": _infer_category_label(role, dept, "Corporate"),
                    "location": loc_str,
                    "locations_list": loc_clean or ["Remote"],
                    "url": j_url,
                    "provider": "Ashby",
                    "date_posted_ts": ts,
                    "date_posted_str": _format_relative_age(ts, now_ts),
                    "sponsorship": "Standard",
                    "feed_type": "corporate_live",
                    "package_inr_lpa": pkg_val,
                    "package_display": pkg_disp,
                    "is_locked": False
                })
        elif kind == "sr":
            url = f"https://api.smartrecruiters.com/v1/companies/{slug}/postings?limit=35"
            raw = _fetch_url_with_timeout(url, timeout=5)
            jobs = json.loads(raw).get("content") or []
            for j in jobs:
                jid = str(j.get("id") or "")
                role = (j.get("name") or "").strip()
                if not jid or not role:
                    continue
                j_url = f"https://jobs.smartrecruiters.com/{slug}/{jid}"
                loc_obj = j.get("location") or {}
                city = (loc_obj.get("city") or "").strip()
                country_c = (loc_obj.get("country") or "").strip().upper()
                loc_parts = [p for p in [city, country_c] if p]
                if loc_obj.get("remote"):
                    loc_parts.append("Remote")
                loc_str = ", ".join(loc_parts) or "Global / Hybrid"
                dept = ((j.get("function") or {}).get("label") or "").strip()
                ts = _parse_iso_timestamp(j.get("releasedDate"), now_ts - 86400)
                pkg_val, pkg_disp = estimate_job_package(role, company_name, "corporate_live", loc_str)
                items.append({
                    "id": f"corp_sr_{slug}_{jid[:12]}",
                    "company": ((j.get("company") or {}).get("name") or company_name).strip(),
                    "role": role,
                    "category": _infer_category_label(role, dept, "Corporate"),
                    "location": loc_str,
                    "locations_list": [loc_str],
                    "url": j_url,
                    "provider": "SmartRecruiters",
                    "date_posted_ts": ts,
                    "date_posted_str": _format_relative_age(ts, now_ts),
                    "sponsorship": "Standard",
                    "feed_type": "corporate_live",
                    "package_inr_lpa": pkg_val,
                    "package_display": pkg_disp,
                    "is_locked": False
                })
    except Exception:
        return []
    items.sort(key=lambda x: x.get("date_posted_ts", 0), reverse=True)
    return items[:MAX_PER_COMPANY_BOARD]


def _fetch_himalayas_jobs() -> List[Dict[str, Any]]:
    """Fetch fresh remote corporate openings via Himalayas public JSON API."""
    now_ts = int(time.time())
    items: List[Dict[str, Any]] = []
    try:
        raw = _fetch_url_with_timeout("https://himalayas.app/jobs/api?limit=35", timeout=6)
        jobs = json.loads(raw).get("jobs") or []
        for idx, j in enumerate(jobs):
            j_url = clean_job_url(j.get("applicationLink") or j.get("guid") or "")
            role = (j.get("title") or "").strip()
            comp = (j.get("companyName") or "").strip()
            if not j_url or not role or not comp:
                continue
            locs = j.get("locationRestrictions") or []
            loc_str = f"Remote ({', '.join(str(x) for x in locs[:2])})" if locs else "Remote ? Worldwide"
            ts = _parse_iso_timestamp(j.get("pubDate"), now_ts - 3600 * (idx + 1))
            cats = j.get("parentCategories") or j.get("categories") or []
            dept = str(cats[0]) if cats else ""
            pkg_val, pkg_disp = estimate_job_package(role, comp, "corporate_live", loc_str)
            items.append({
                "id": f"corp_him_{abs(hash(j_url)) % 10000000}",
                "company": comp,
                "role": role,
                "category": _infer_category_label(role, dept, "Corporate"),
                "location": loc_str,
                "locations_list": [loc_str],
                "url": j_url,
                "provider": "Himalayas",
                "date_posted_ts": ts,
                "date_posted_str": _format_relative_age(ts, now_ts),
                "sponsorship": "Standard",
                "feed_type": "corporate_live",
                "package_inr_lpa": pkg_val,
                "package_display": pkg_disp,
                "is_locked": False
            })
    except Exception:
        pass
    return items


def _fetch_arbeitnow_jobs() -> List[Dict[str, Any]]:
    """Fetch fresh European & global direct openings from Arbeitnow public JSON API."""
    now_ts = int(time.time())
    items: List[Dict[str, Any]] = []
    try:
        raw = _fetch_url_with_timeout("https://www.arbeitnow.com/api/job-board-api", timeout=6)
        jobs = (json.loads(raw).get("data") or [])[:45]
        for idx, j in enumerate(jobs):
            j_url = clean_job_url(j.get("url") or "")
            role = (j.get("title") or "").strip()
            comp = (j.get("company_name") or "").strip()
            if not j_url or not role or not comp:
                continue
            raw_loc = (j.get("location") or "").strip()
            is_rem = bool(j.get("remote"))
            loc_str = f"{raw_loc} (Remote)".strip() if (raw_loc and is_rem) else (raw_loc or ("Remote ? EU/Global" if is_rem else "Europe / Hybrid"))
            ts = _parse_iso_timestamp(j.get("created_at"), now_ts - 1800 * (idx + 1))
            tags = j.get("tags") or []
            pkg_val, pkg_disp = estimate_job_package(role, comp, "corporate_live", loc_str)
            items.append({
                "id": f"corp_arb_{abs(hash(j_url)) % 10000000}",
                "company": comp,
                "role": role,
                "category": _infer_category_label(role, str(tags[0] if tags else ""), "Corporate"),
                "location": loc_str,
                "locations_list": [loc_str],
                "url": j_url,
                "provider": "Arbeitnow",
                "date_posted_ts": ts,
                "date_posted_str": _format_relative_age(ts, now_ts),
                "sponsorship": "Standard",
                "feed_type": "corporate_live",
                "package_inr_lpa": pkg_val,
                "package_display": pkg_disp,
                "is_locked": False
            })
    except Exception:
        pass
    return items


def _fetch_remotive_jobs() -> List[Dict[str, Any]]:
    """Fetch global remote openings from Remotive public JSON API."""
    now_ts = int(time.time())
    items: List[Dict[str, Any]] = []
    try:
        raw = _fetch_url_with_timeout("https://remotive.com/api/remote-jobs?limit=30", timeout=6)
        jobs = json.loads(raw).get("jobs") or []
        for idx, j in enumerate(jobs):
            j_url = clean_job_url(j.get("url") or "")
            role = (j.get("title") or "").strip()
            comp = (j.get("company_name") or "").strip()
            if not j_url or not role or not comp:
                continue
            loc_str = (j.get("candidate_required_location") or "Remote ? Worldwide").strip()
            ts = _parse_iso_timestamp(j.get("publication_date"), now_ts - 7200 * (idx + 1))
            pkg_val, pkg_disp = estimate_job_package(role, comp, "corporate_live", loc_str)
            items.append({
                "id": f"corp_rmv_{j.get('id', abs(hash(j_url)) % 1000000)}",
                "company": comp,
                "role": role,
                "category": _infer_category_label(role, str(j.get("category") or ""), "Corporate"),
                "location": loc_str,
                "locations_list": [loc_str],
                "url": j_url,
                "provider": "Remotive",
                "date_posted_ts": ts,
                "date_posted_str": _format_relative_age(ts, now_ts),
                "sponsorship": "Standard",
                "feed_type": "corporate_live",
                "package_inr_lpa": pkg_val,
                "package_display": pkg_disp,
                "is_locked": False
            })
    except Exception:
        pass
    return items


_FEED_ECU_CACHE: Dict[str, Any] = {"ts": 0.0, "enabled_feeds": {"corporate_live": True, "internships": True, "entrylevel": True, "aiml": True}, "max_job_age_days": 90, "custom_boards": []}


def invalidate_feed_ecu_cache():
    _FEED_ECU_CACHE["ts"] = 0.0


def _get_feed_ecu_config() -> Dict[str, Any]:
    now = time.time()
    if (now - float(_FEED_ECU_CACHE.get("ts") or 0)) < 15.0:
        return _FEED_ECU_CACHE
    enabled = {"corporate_live": True, "internships": True, "entrylevel": True, "aiml": True}
    max_days = 90
    custom_boards: List[Tuple[str, str, str]] = []
    try:
        from core.auth_db import get_db
        with get_db() as conn:
            cursor = conn.cursor()
            cursor.execute("SELECT key, value FROM kv_settings WHERE key IN ('platform_controls', 'custom_ats_boards');")
            for row in cursor.fetchall():
                if row["key"] == "platform_controls" and row["value"]:
                    ctrl = json.loads(row["value"])
                    if isinstance(ctrl, dict):
                        if isinstance(ctrl.get("enabled_feeds"), dict):
                            for k, v in ctrl["enabled_feeds"].items():
                                enabled[k] = bool(v)
                        if ctrl.get("max_job_age_days"):
                            try:
                                max_days = max(1, min(365, int(ctrl["max_job_age_days"])))
                            except (TypeError, ValueError):
                                pass
                elif row["key"] == "custom_ats_boards" and row["value"]:
                    arr = json.loads(row["value"])
                    if isinstance(arr, list):
                        for entry in arr:
                            if isinstance(entry, dict) and entry.get("provider") and entry.get("slug") and entry.get("company"):
                                custom_boards.append((str(entry["provider"]), str(entry["slug"]), str(entry["company"])))
    except Exception:
        pass
    _FEED_ECU_CACHE["enabled_feeds"] = enabled
    _FEED_ECU_CACHE["max_job_age_days"] = max_days
    _FEED_ECU_CACHE["custom_boards"] = custom_boards
    _FEED_ECU_CACHE["ts"] = now
    return _FEED_ECU_CACHE


def _fetch_corporate_live_feeds() -> List[Dict[str, Any]]:
    """Fetch fresh direct corporate postings concurrently across ATS boards & curated remote/global APIs."""
    collected: List[Dict[str, Any]] = []
    all_boards = list(CORPORATE_ATS_BOARDS) + list(_get_feed_ecu_config().get("custom_boards") or [])
    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
        futures = [pool.submit(_fetch_single_ats_board, b) for b in all_boards]
        futures.append(pool.submit(_fetch_himalayas_jobs))
        futures.append(pool.submit(_fetch_arbeitnow_jobs))
        futures.append(pool.submit(_fetch_remotive_jobs))
        for fut in concurrent.futures.as_completed(futures, timeout=16):
            try:
                res = fut.result()
                if res:
                    collected.extend(res)
            except Exception:
                pass
    collected.sort(key=lambda x: x.get("date_posted_ts", 0), reverse=True)
    return collected[:MAX_STORED_CORPORATE_LIVE]


def _sync_single_feed(feed_type: str):
    """Internal sync logic executed in background and throttled live refreshes."""
    disk_file = os.path.join(CACHE_DIR, f"{feed_type}_cache.json")
    existing_items = []
    if os.path.exists(disk_file):
        try:
            with open(disk_file, "r", encoding="utf-8") as f:
                existing_items = json.load(f)
        except Exception:
            existing_items = []

    if feed_type in ("internships", "entrylevel") and len(existing_items) > 50:
        _now_chk = time.time()
        _today_chk = sum(1 for x in existing_items if (_now_chk - float(x.get("date_posted_ts") or 0)) < 86400)
        if _today_chk >= int(len(existing_items) * 0.95):
            print(f"[CURATED SYNC] Repairing collapsed timestamps in '{feed_type}' cache...")
            existing_items = []
    existing_urls = {item.get("url"): idx for idx, item in enumerate(existing_items) if item.get("url")}
    fetched_items = []

    try:
        if feed_type == "corporate_live":
            fetched_items = _fetch_corporate_live_feeds()
        elif feed_type == "internships":
            raw_text = _fetch_url_with_timeout(INTERNSHIPS_URL, timeout=12)
            raw_json = json.loads(raw_text)
            for item in raw_json:
                norm = _normalize_simplify_listing(item, "internships")
                if norm:
                    fetched_items.append(norm)

        elif feed_type == "entrylevel":
            raw_text = _fetch_url_with_timeout(NEW_GRAD_URL, timeout=12)
            raw_json = json.loads(raw_text)
            for item in raw_json:
                norm = _normalize_simplify_listing(item, "entrylevel")
                if norm:
                    fetched_items.append(norm)

        elif feed_type == "aiml":
            raw_md = _fetch_url_with_timeout(AI_COLLEGE_URL, timeout=10)
            fetched_items = _parse_speedyapply_ai(raw_md)

        if feed_type == "corporate_live" and fetched_items:
            # For live ATS boards, keep active board items authoritative while preserving newly updated timestamps
            fetched_map = {it["url"]: it for it in fetched_items if it.get("url")}
            new_discoveries = 0
            now_ts = int(time.time())
            for u, item in fetched_map.items():
                if u not in existing_urls and existing_items:
                    new_discoveries += 1
                    # Preserve authentic ATS/API publication timestamps; only backfill missing timestamps
                    if not item.get("date_posted_ts") or int(item.get("date_posted_ts") or 0) <= 100000:
                        item["date_posted_ts"] = now_ts
                    item["date_posted_str"] = _format_relative_age(int(item["date_posted_ts"]), now_ts)
            merged = sorted(fetched_map.values(), key=lambda x: x.get("date_posted_ts", 0), reverse=True)[:MAX_STORED_CORPORATE_LIVE]
            if new_discoveries:
                print(f"[CURATED SYNC] Discovered {new_discoveries} new corporate direct jobs in 'corporate_live'")
        else:
            # Merge newly discovered listings with existing cache WITHOUT wiping historical dates on cold boot
            had_existing_cache = len(existing_items) > 0
            new_jobs = []
            for item in fetched_items:
                url = item.get("url")
                if url and url not in existing_urls:
                    if had_existing_cache and not item.get("date_posted_ts"):
                        item["date_posted_ts"] = int(time.time())
                        item["date_posted_str"] = "Today"
                    elif not item.get("date_posted_ts"):
                        item["date_posted_ts"] = int(time.time())
                        item["date_posted_str"] = "Today"
                    new_jobs.append(item)
                    existing_urls[url] = len(existing_items)

            if new_jobs:
                print(f"[CURATED SYNC] Discovered {len(new_jobs)} new live listings for '{feed_type}'")
                merged = new_jobs + existing_items
            else:
                merged = existing_items if existing_items else fetched_items

        if merged:
            with open(disk_file, "w", encoding="utf-8") as f:
                json.dump(merged, f)
            with _CACHE_LOCK:
                _MEMORY_CACHE[feed_type] = {"data": merged, "timestamp": time.time()}
            _LAST_SYNC_TIMES[feed_type] = time.time()
            _bump_feeds_version()
            print(f"[CURATED SYNC] Synced '{feed_type}': total {len(merged)} active stored listings.")
    except Exception as e:
        print(f"[CURATED SYNC] Live fetch warning for '{feed_type}': {e} (continuing with cached items)")


def trigger_live_refresh(force: bool = True) -> bool:
    """Perform a fast, cooldown-protected live ATS check when the candidate clicks Refresh."""
    global _LAST_MANUAL_REFRESH_TS
    now = time.time()
    with _REFRESH_LOCK:
        if not force or (now - _LAST_MANUAL_REFRESH_TS) < MANUAL_REFRESH_COOLDOWN:
            return False
        _LAST_MANUAL_REFRESH_TS = now
    # Trigger background ATS refresh across all feeds without blocking UI Refresh button
    threading.Thread(target=sync_all_feeds_background, daemon=True).start()
    return True


def sync_all_feeds_background():
    """Background routine to keep all global IT & Non-IT feeds continuously fresh."""
    global _IS_SYNCING
    with _SYNC_LOCK:
        if _IS_SYNCING:
            return
        _IS_SYNCING = True

    try:
        print("[CURATED SYNC] Starting background live feed synchronization...")
        for ft in ["corporate_live", "internships", "aiml", "entrylevel"]:
            try:
                _sync_single_feed(ft)
            except Exception as e:
                print(f"[CURATED SYNC] Error syncing {ft}: {e}")
        print("[CURATED SYNC] Completed background live feed check.")
    finally:
        with _SYNC_LOCK:
            _IS_SYNCING = False


def start_curated_feed_scheduler():
    """Starts the 15-minute live background sync daemon."""
    global _SCHEDULER_STARTED
    if _SCHEDULER_STARTED:
        return
    _SCHEDULER_STARTED = True

    def _daemon_loop():
        # First check on startup in background (delay 4s to avoid blocking server boot)
        time.sleep(4)
        sync_all_feeds_background()

        while True:
            time.sleep(SYNC_INTERVAL)
            try:
                sync_all_feeds_background()
            except Exception as err:
                print(f"[CURATED SYNC] Scheduled sync error: {err}")

    t = threading.Thread(target=_daemon_loop, daemon=True, name="CuratedFeedsSyncDaemon")
    t.start()
    print("[CURATED SYNC] Live multi-domain feeds background 15m scheduler initialized.")

def get_feed_data(feed_type: str) -> List[Dict[str, Any]]:
    """Retrieve verified feed data with local disk and memory caching (instant, non-blocking)."""
    now = time.time()

    # 1. Check in-memory cache first (sub-millisecond)
    with _CACHE_LOCK:
        cached = _MEMORY_CACHE.get(feed_type)
        if cached and cached.get("data"):
            # Check if 8 hours have passed since last sync
            if (now - _LAST_SYNC_TIMES.get(feed_type, 0)) > SYNC_INTERVAL:
                threading.Thread(target=sync_all_feeds_background, daemon=True).start()
            return cached["data"]

    # 2. Check local disk cache (instant disk load, 5-10ms)
    disk_file = os.path.join(CACHE_DIR, f"{feed_type}_cache.json")
    if os.path.exists(disk_file):
        try:
            with open(disk_file, "r", encoding="utf-8") as f:
                data = json.load(f)
                if data:
                    if feed_type in ("internships", "entrylevel") and len(data) > 50:
                        today_cnt = sum(1 for x in data if (now - float(x.get("date_posted_ts") or 0)) < 86400)
                        if today_cnt >= int(len(data) * 0.95):
                            print(f"[CURATED FEEDS] Detected collapsed 'Today' timestamps on '{feed_type}', refreshing authentic historical dates...")
                            data = []
                    if data:
                        with _CACHE_LOCK:
                            _MEMORY_CACHE[feed_type] = {"data": data, "timestamp": now}
                    _LAST_SYNC_TIMES[feed_type] = os.path.getmtime(disk_file)
                    # Trigger background sync if older than 8h
                    if (now - _LAST_SYNC_TIMES[feed_type]) > SYNC_INTERVAL:
                        threading.Thread(target=sync_all_feeds_background, daemon=True).start()
                    return data
        except Exception as e:
            print(f"[CURATED FEEDS] Disk cache read warning ({feed_type}): {e}")

    # 3. If disk cache is completely missing on first run, do a quick load or fallback
    _sync_single_feed(feed_type)
    with _CACHE_LOCK:
        return _MEMORY_CACHE.get(feed_type, {}).get("data", [])

US_STATE_CODES = {
    'AL','AK','AZ','AR','CA','CO','CT','DE','FL','GA','HI','ID','IL','IN','IA',
    'KS','KY','LA','ME','MD','MA','MI','MN','MS','MO','MT','NE','NV','NH','NJ',
    'NM','NY','NC','ND','OH','OK','OR','PA','RI','SC','SD','TN','TX','UT','VT',
    'VA','WA','WV','WI','WY','DC'
}
CA_PROVINCE_CODES = {'ON','BC','QC','AB','MB','SK','NS','NB','NL','PE'}

_LOCAL_CORPORATE_CACHE: List[Dict[str, Any]] = []
_LOCAL_CORPORATE_LOADED = False
_LOCAL_CORPORATE_LOCK = threading.Lock()

def load_local_corporate_jobs() -> List[Dict[str, Any]]:
    """Loads verified direct corporate jobs from local verified datasets (India & Global)."""
    global _LOCAL_CORPORATE_CACHE, _LOCAL_CORPORATE_LOADED
    with _LOCAL_CORPORATE_LOCK:
        if _LOCAL_CORPORATE_LOADED and _LOCAL_CORPORATE_CACHE:
            return _LOCAL_CORPORATE_CACHE

        base_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
        root_dir = os.path.dirname(base_dir)
        extra = []
        seen = set()

        file_list = [
            'final_verified_jobs.json',
            'matched_jobs.json',
            'targeted_south_and_remote.json',
            'filtered_target_jobs.json'
        ]

        for fname in file_list:
            paths_to_check = [os.path.join(root_dir, fname), os.path.join(base_dir, fname)]
            p = next((path for path in paths_to_check if os.path.exists(path)), None)
            if not p:
                continue

            try:
                with open(p, 'r', encoding='utf-8') as f:
                    items = json.load(f)
                for it in items:
                    u = it.get('url') or it.get('public_slug')
                    if u and u not in seen:
                        seen.add(u)
                        posted = it.get('posted_at')
                        ts = 1731000000
                        if isinstance(posted, (int, float)):
                            ts = int(posted)
                        elif isinstance(posted, str):
                            try:
                                dt = datetime.datetime.fromisoformat(posted.replace('Z', '+00:00'))
                                ts = int(dt.timestamp())
                            except Exception:
                                ts = 1731000000

                        norm = {
                            'company': it.get('company', 'Direct Corporate'),
                            'role': it.get('title', 'Corporate Opening'),
                            'location': it.get('location', 'Remote / Hybrid'),
                            'locations_list': [str(c).lower() for c in (it.get('cities') or [])] + [str(r).lower() for r in (it.get('countries') or [])],
                            'url': clean_job_url(it.get('url', '')),
                            'feed_type': 'aiml' if it.get('is_tech') else 'entrylevel',
                            'category': 'Tech / AI' if it.get('is_tech') else 'Corporate',
                            'date_posted_ts': ts,
                            'skills': [str(s).lower() for s in (it.get('skills') or [])],
                            'description': it.get('description', '')
                        }
                        extra.append(norm)
            except Exception as e:
                print(f"[CURATED] Warning reading local corporate dataset {fname}: {e}")

        _LOCAL_CORPORATE_CACHE = extra
        _LOCAL_CORPORATE_LOADED = True
        return _LOCAL_CORPORATE_CACHE


def matches_country_filter(item: Dict[str, Any], target_country: str) -> bool:
    """Matches a job against a requested country or city filter using name, aliases, states, and hubs."""
    if not target_country or target_country.lower() in ["all", "any", "any location", "all locations", "all countries", "worldwide"]:
        return True

    # 1. Alternative split (only for / or | or ' or ')
    alt_parts = [p.strip() for p in re.split(r'[/|]| or ', target_country, flags=re.IGNORECASE) if p.strip()]
    if len(alt_parts) > 1:
        return any(matches_country_filter(item, p) for p in alt_parts)

    t = target_country.strip().lower()
    loc = (item.get("location") or "").lower()
    locs_list = [str(l).lower() for l in (item.get("locations_list") or [])]
    full_loc_text = " ".join([loc] + locs_list)
    raw_loc = item.get("location") or ""

    # Remote / Worldwide target
    if t in ["remote", "worldwide", "remote / worldwide", "remote / work from home", "work from home", "wfh", "remote only", "global", "anywhere"]:
        return any(k in full_loc_text for k in ["remote", "work from home", "worldwide", "anywhere", "global"])

    # Extract primary city candidate if format is "City, Country" or "City, State (Country)"
    # E.g. "Austin, America" -> "austin", "Bengaluru, India" -> "bengaluru", "Dublin, Ireland" -> "dublin"
    city_candidate = t.split(',')[0].strip() if ',' in t else t
    city_candidate = re.sub(r'\(.*?\)', '', city_candidate).strip()
    t_clean = re.sub(r'\(.*?\)', '', t).strip()

    # 1. Comprehensive Indian City Hubs
    indian_city_map = {
        "bengaluru": ["bengaluru", "bangalore", "blr"],
        "bangalore": ["bengaluru", "bangalore", "blr"],
        "blr": ["bengaluru", "bangalore", "blr"],
        "chennai": ["chennai", "madras"],
        "hyderabad": ["hyderabad", "secunderabad"],
        "pune": ["pune"],
        "mumbai": ["mumbai", "bombay", "navi mumbai", "thane"],
        "delhi": ["delhi", "new delhi", "noida", "gurgaon", "gurugram", "delhi ncr"],
        "noida": ["noida", "greater noida", "delhi ncr"],
        "gurgaon": ["gurgaon", "gurugram", "delhi ncr"],
        "gurugram": ["gurgaon", "gurugram", "delhi ncr"],
        "kolkata": ["kolkata", "calcutta"],
        "ahmedabad": ["ahmedabad"],
        "coimbatore": ["coimbatore"],
        "kochi": ["kochi", "cochin", "ernakulam"],
        "trivandrum": ["trivandrum", "thiruvananthapuram"],
        "chandigarh": ["chandigarh", "mohali", "panchkula"],
        "jaipur": ["jaipur"],
        "indore": ["indore"],
        "lucknow": ["lucknow"],
        "bhubaneswar": ["bhubaneswar"],
        "visakhapatnam": ["visakhapatnam", "vizag"],
        "surat": ["surat"],
        "nagpur": ["nagpur"],
        "kanpur": ["kanpur"],
        "thane": ["thane"],
        "bhopal": ["bhopal"],
        "patna": ["patna"],
        "vadodara": ["vadodara", "baroda"],
        "ghaziabad": ["ghaziabad"],
        "ludhiana": ["ludhiana"],
        "agra": ["agra"],
        "nashik": ["nashik"],
        "faridabad": ["faridabad"],
        "meerut": ["meerut"],
        "rajkot": ["rajkot"],
        "varanasi": ["varanasi", "banaras", "kashi"],
        "srinagar": ["srinagar"],
        "aurangabad": ["aurangabad"],
        "dhanbad": ["dhanbad"],
        "amritsar": ["amritsar"],
        "navi mumbai": ["navi mumbai"],
        "allahabad": ["allahabad", "prayagraj"],
        "prayagraj": ["allahabad", "prayagraj"],
        "howrah": ["howrah"],
        "ranchi": ["ranchi"],
        "gwalior": ["gwalior"],
        "jabalpur": ["jabalpur"],
        "vijayawada": ["vijayawada"],
        "jodhpur": ["jodhpur"],
        "madurai": ["madurai"],
        "raipur": ["raipur"],
        "kota": ["kota"],
        "guwahati": ["guwahati"],
        "solapur": ["solapur"],
        "hubli": ["hubli", "dharwad"],
        "dharwad": ["hubli", "dharwad"],
        "mysore": ["mysore", "mysuru"],
        "mysuru": ["mysore", "mysuru"],
        "tiruchirappalli": ["tiruchirappalli", "trichy"],
        "trichy": ["tiruchirappalli", "trichy"],
        "bareilly": ["bareilly"],
        "aligarh": ["aligarh"],
        "tiruppur": ["tiruppur"],
        "moradabad": ["moradabad"],
        "jalandhar": ["jalandhar"],
        "salem": ["salem"],
        "warangal": ["warangal"],
        "guntur": ["guntur"],
        "bhiwandi": ["bhiwandi"],
        "saharanpur": ["saharanpur"],
        "gorakhpur": ["gorakhpur"],
        "bikaner": ["bikaner"],
        "amravati": ["amravati"],
        "jamshedpur": ["jamshedpur"],
        "bhilai": ["bhilai"],
        "cuttack": ["cuttack"],
        "firozabad": ["firozabad"],
        "calicut": ["calicut", "kozhikode"],
        "kozhikode": ["calicut", "kozhikode"],
        "thrissur": ["thrissur"],
        "mangalore": ["mangalore", "mangaluru"],
        "mangaluru": ["mangalore", "mangaluru"],
        "belgaum": ["belgaum", "belagavi"],
        "belagavi": ["belgaum", "belagavi"],
        "udupi": ["udupi"],
        "dehradun": ["dehradun"],
        "shimla": ["shimla"],
        "jammu": ["jammu"],
        "goa": ["goa", "panaji"],
        "panaji": ["goa", "panaji"],
        "pondicherry": ["pondicherry", "puducherry"],
        "puducherry": ["pondicherry", "puducherry"]
    }

    # 2. Comprehensive Global City Hubs
    global_city_map = {
        "austin": ["austin"],
        "seattle": ["seattle"],
        "san francisco": ["san francisco", "sf", "bay area", "silicon valley"],
        "san jose": ["san jose", "silicon valley", "sunnyvale", "santa clara", "mountain view", "palo alto"],
        "new york": ["new york", "nyc", "ny"],
        "boston": ["boston", "cambridge"],
        "chicago": ["chicago"],
        "los angeles": ["los angeles", "la"],
        "denver": ["denver"],
        "atlanta": ["atlanta"],
        "dallas": ["dallas", "fort worth"],
        "houston": ["houston"],
        "san diego": ["san diego"],
        "portland": ["portland"],
        "washington": ["washington", "dc"],
        "miami": ["miami"],
        "philadelphia": ["philadelphia"],
        "phoenix": ["phoenix"],
        "minneapolis": ["minneapolis"],
        "raleigh": ["raleigh", "durham"],
        "salt lake city": ["salt lake city"],
        "detroit": ["detroit"],
        "charlotte": ["charlotte"],
        "tampa": ["tampa"],
        "orlando": ["orlando"],
        "nashville": ["nashville"],
        "pittsburgh": ["pittsburgh"],
        "boulder": ["boulder"],
        "sunnyvale": ["sunnyvale"],
        "mountain view": ["mountain view"],
        "palo alto": ["palo alto"],
        "santa clara": ["santa clara"],
        "cupertino": ["cupertino"],
        "redmond": ["redmond"],
        "bellevue": ["bellevue"],
        "london": ["london"],
        "manchester": ["manchester"],
        "birmingham": ["birmingham"],
        "edinburgh": ["edinburgh"],
        "glasgow": ["glasgow"],
        "bristol": ["bristol"],
        "cambridge": ["cambridge"],
        "oxford": ["oxford"],
        "leeds": ["leeds"],
        "dublin": ["dublin"],
        "cork": ["cork"],
        "galway": ["galway"],
        "limerick": ["limerick"],
        "toronto": ["toronto"],
        "vancouver": ["vancouver"],
        "montreal": ["montreal"],
        "ottawa": ["ottawa"],
        "waterloo": ["waterloo"],
        "calgary": ["calgary"],
        "edmonton": ["edmonton"],
        "berlin": ["berlin"],
        "munich": ["munich"],
        "frankfurt": ["frankfurt"],
        "hamburg": ["hamburg"],
        "stuttgart": ["stuttgart"],
        "cologne": ["cologne"],
        "amsterdam": ["amsterdam"],
        "rotterdam": ["rotterdam"],
        "utrecht": ["utrecht"],
        "eindhoven": ["eindhoven"],
        "paris": ["paris"],
        "lyon": ["lyon"],
        "toulouse": ["toulouse"],
        "zurich": ["zurich"],
        "geneva": ["geneva"],
        "lausanne": ["lausanne"],
        "basel": ["basel"],
        "stockholm": ["stockholm"],
        "gothenburg": ["gothenburg"],
        "copenhagen": ["copenhagen"],
        "oslo": ["oslo"],
        "helsinki": ["helsinki"],
        "warsaw": ["warsaw"],
        "krakow": ["krakow"],
        "wroclaw": ["wroclaw"],
        "madrid": ["madrid"],
        "barcelona": ["barcelona"],
        "valencia": ["valencia"],
        "milan": ["milan"],
        "rome": ["rome"],
        "vienna": ["vienna"],
        "brussels": ["brussels"],
        "lisbon": ["lisbon"],
        "porto": ["porto"],
        "prague": ["prague"],
        "tallinn": ["tallinn"],
        "bucharest": ["bucharest"],
        "singapore": ["singapore"],
        "dubai": ["dubai"],
        "abu dhabi": ["abu dhabi"],
        "riyadh": ["riyadh"],
        "tel aviv": ["tel aviv"],
        "tokyo": ["tokyo"],
        "osaka": ["osaka"],
        "seoul": ["seoul"],
        "sydney": ["sydney"],
        "melbourne": ["melbourne"],
        "brisbane": ["brisbane"],
        "perth": ["perth"],
        "auckland": ["auckland"],
        "wellington": ["wellington"],
        "hong kong": ["hong kong"],
        "taipei": ["taipei"],
        "sao paulo": ["sao paulo"],
        "rio de janeiro": ["rio de janeiro", "rio"],
        "mexico city": ["mexico city"],
        "buenos aires": ["buenos aires"],
        "cape town": ["cape town"],
        "johannesburg": ["johannesburg"]
    }

    # Match City candidate first (takes priority over broad country match when city is supplied)
    all_cities = {**indian_city_map, **global_city_map}
    for city_key, aliases in all_cities.items():
        if city_candidate == city_key or f" {city_key} " in f" {city_candidate} ":
            # If matching Dublin, make sure it's not Dublin, OH or Dublin, CA unless target explicitly asked for Ohio/CA
            if city_key == "dublin" and not any(us_s in t for us_s in ["oh", "ca", "ohio", "california"]):
                if any(us_s in full_loc_text for us_s in [", oh", ", ca", "ohio", "california"]):
                    return False
            return any(a in full_loc_text for a in aliases)

    # 3. Broad Country Targets
    if t in ["india", "ind", "bharat", "pan-india", "india (all cities)"]:
        if re.search(r'\bindia\b', full_loc_text) and not any(k in full_loc_text for k in ["indiana", "indianapolis"]):
            return True
        return any(c in full_loc_text for c in indian_city_map)

    if t in ["ireland", "ie", "ireland (all cities)"]:
        if re.search(r'\b(ireland|ie)\b', full_loc_text):
            return True
        if "dublin" in full_loc_text and not any(us_st in full_loc_text for us_st in [", oh", ", ca", "ohio", "california"]):
            return True
        return any(c in full_loc_text for c in ["cork", "galway", "limerick"])

    if t in ["united states", "america", "usa", "us", "united states (america)", "united states (usa)"]:
        if any(k in full_loc_text for k in ["united states", "usa", "u.s.", "america"]):
            return True
        for st in US_STATE_CODES:
            if re.search(r'[\s,]' + st + r'(\b|\+|$)', raw_loc):
                return True
        return any(c in full_loc_text for c in [
            "san francisco", "sf", "silicon valley", "new york", "nyc", "seattle",
            "austin", "chicago", "boston", "los angeles", "atlanta", "denver",
            "palo alto", "mountain view", "sunnyvale", "san jose", "dallas", "houston"
        ])

    if t in ["united kingdom", "uk", "great britain", "england", "scotland", "wales", "united kingdom (uk)"]:
        if any(k in full_loc_text for k in ["united kingdom", "england", "scotland", "wales", "great britain"]):
            return True
        if re.search(r'[\s,]uk\b', full_loc_text):
            return True
        return any(c in full_loc_text for c in ["london", "manchester", "birmingham", "edinburgh", "bristol", "cambridge", "oxford", "glasgow", "leeds"])

    if t in ["canada", "can"]:
        if "canada" in full_loc_text:
            return True
        for pr in CA_PROVINCE_CODES:
            if re.search(r'[\s,]' + pr + r'(\b|\+|$)', raw_loc):
                return True
        return any(c in full_loc_text for c in ["toronto", "vancouver", "montreal", "ottawa", "waterloo", "calgary", "edmonton"])

    if t in ["germany", "deutschland", "de"]:
        return any(k in full_loc_text for k in ["germany", "deutschland", "berlin", "munich", "frankfurt", "hamburg", "stuttgart", "cologne"])

    if t in ["australia", "au"]:
        return any(k in full_loc_text for k in ["australia", "sydney", "melbourne", "brisbane", "perth", "canberra", "adelaide"])

    if t in ["netherlands", "holland", "nl"]:
        return any(k in full_loc_text for k in ["netherlands", "holland", "amsterdam", "rotterdam", "utrecht", "eindhoven", "the hague"])

    if t in ["singapore", "sg"]:
        return "singapore" in full_loc_text

    if t in ["france", "fr"]:
        return any(k in full_loc_text for k in ["france", "paris", "lyon", "toulouse"])

    if t in ["switzerland", "ch"]:
        return any(k in full_loc_text for k in ["switzerland", "zurich", "geneva", "lausanne", "basel"])

    if t in ["united arab emirates", "uae", "dubai", "abu dhabi", "united arab emirates (uae)"]:
        return any(k in full_loc_text for k in ["uae", "united arab emirates", "dubai", "abu dhabi"])

    if t in ["japan", "jp"]:
        return any(k in full_loc_text for k in ["japan", "tokyo", "osaka", "kyoto"])

    if t in ["spain", "es"]:
        return any(k in full_loc_text for k in ["spain", "madrid", "barcelona", "valencia"])

    if t in ["sweden", "se"]:
        return any(k in full_loc_text for k in ["sweden", "stockholm", "gothenburg"])

    if t in ["poland", "pl"]:
        return any(k in full_loc_text for k in ["poland", "warsaw", "krakow", "wroclaw"])

    if t in ["brazil", "br"]:
        return any(k in full_loc_text for k in ["brazil", "brasil", "sao paulo", "rio"])

    # Fallback to direct substring match for any other custom city or country
    return city_candidate in full_loc_text or t_clean in full_loc_text


def query_curated_feed(
    feed_type: str = "internships",
    query: str = "",
    category: str = "All",
    location: str = "all",
    time_filter: str = "all",
    sort_by: str = "latest",
    limit: int = 30,
    offset: int = 0,
    user_is_paid: bool = False,
    user_is_logged_in: bool = True
) -> Dict[str, Any]:
    """Search, filter, and paginate through verified direct feeds."""
    ecu = _get_feed_ecu_config()
    if not ecu.get("enabled_feeds", {}).get(feed_type, True):
        return {"total": 0, "items": [], "categories": []}
    all_items = get_feed_data(feed_type)
    if not all_items:
        return {"total": 0, "items": [], "categories": []}

    all_categories = sorted(list(set(item.get("category", "General") for item in all_items if item.get("category"))))

    filtered = []
    q_tokens = [t.lower().strip() for t in query.split() if t.strip()]
    now_ts = int(time.time())

    for item in all_items:
        if location and location.lower() not in ["all", "any", "all locations", "all countries", "worldwide"]:
            if not matches_country_filter(item, location):
                continue

        item_cat = (item.get("category") or "").lower()
        if category and category.lower() not in ["all", "any"]:
            cat_target = category.lower()
            if cat_target in ["tech", "software"]:
                if not any(k in item_cat for k in ["software", "tech", "engineering"]):
                    continue
            elif cat_target in ["ai", "data"]:
                if not any(k in item_cat for k in ["ai", "ml", "data", "machine learning"]):
                    continue
            elif cat_target == "quant":
                if "quant" not in item_cat:
                    continue
            elif cat_target == "product":
                if "product" not in item_cat:
                    continue
            elif cat_target == "hardware":
                if "hardware" not in item_cat:
                    continue
            elif cat_target != item_cat:
                continue

        if time_filter and time_filter != "all":
            posted_ts = item.get("date_posted_ts", 0)
            if time_filter == "24h" and (now_ts - posted_ts > 86400 * 1.5):
                continue
            elif time_filter == "7d" and (now_ts - posted_ts > 86400 * 7):
                continue
            elif time_filter == "30d" and (now_ts - posted_ts > 86400 * 30):
                continue

        if q_tokens:
            haystack = f"{item.get('company', '')} {item.get('role', '')} {item.get('location', '')} {item.get('category', '')}".lower()
            if not all(token in haystack for token in q_tokens):
                continue

        filtered.append(item)

    if sort_by == "free_jobs":
        filtered = [
            x for x in filtered
            if (x.get("date_posted_ts", 0) and ((now_ts - x.get("date_posted_ts", 0)) // 86400) > 4)
        ]
        filtered.sort(key=lambda x: x.get("date_posted_ts", 0), reverse=True)
    elif sort_by == "oldest":
        filtered.sort(key=lambda x: x.get("date_posted_ts", 0), reverse=False)
    elif sort_by == "package_desc":
        filtered.sort(key=lambda x: (x.get("package_inr_lpa") or estimate_job_package(x.get("role", ""), x.get("company", ""), x.get("feed_type", feed_type))[0]), reverse=True)
    elif sort_by == "package_asc":
        filtered.sort(key=lambda x: (x.get("package_inr_lpa") or estimate_job_package(x.get("role", ""), x.get("company", ""), x.get("feed_type", feed_type))[0]), reverse=False)
    else:
        filtered.sort(key=lambda x: x.get("date_posted_ts", 0), reverse=True)

    # Founder Growth Interleaving for Curated Modals: on initial view (offset=0, sort=latest, time=all),
    # mix fresh 0-4d Pro cards with unlocked 5+ day Free cards so free users immediately see working direct portals!
    if not user_is_paid and sort_by == "latest" and (time_filter in ("all", "30d")) and len(filtered) > 10:
        first_batch = filtered[:limit]
        free_in_batch = sum(1 for x in first_batch if (now_ts - float(x.get("date_posted_ts") or now_ts)) // 86400 > 4)
        if free_in_batch < 6:
            fresh_pool = [x for x in filtered if (now_ts - float(x.get("date_posted_ts") or now_ts)) // 86400 <= 4]
            free_pool = [x for x in filtered if (now_ts - float(x.get("date_posted_ts") or now_ts)) // 86400 > 4]
            if free_pool:
                mixed = []
                fi, ri = 0, 0
                while len(mixed) < len(filtered) and (fi < len(fresh_pool) or ri < len(free_pool)):
                    for _ in range(2):
                        if fi < len(fresh_pool):
                            mixed.append(fresh_pool[fi])
                            fi += 1
                    for _ in range(2):
                        if ri < len(free_pool):
                            mixed.append(free_pool[ri])
                            ri += 1
                filtered = mixed

    # Company diversity guard: avoid 4-5 consecutive rows from the same company in top results
    if len(filtered) > 3 and sort_by in ("best_match", "free_jobs"):
        diversified = []
        deferred = []
        comp_counts: Dict[str, int] = {}
        for item in filtered:
            ck = (item.get("company") or "").strip().lower()
            cnt = comp_counts.get(ck, 0)
            if len(diversified) < 20 and cnt >= 2:
                deferred.append(item)
            else:
                comp_counts[ck] = cnt + 1
                diversified.append(item)
        filtered = diversified + deferred

    total_count = len(filtered)
    page_slice = filtered[offset : offset + limit]

    processed_items = []
    for idx, item in enumerate(page_slice):
        item_copy = dict(item)
        pkg_val, pkg_disp = estimate_job_package(item_copy.get("role", ""), item_copy.get("company", ""), item_copy.get("feed_type", feed_type), item_copy.get("location", ""))
        item_copy["package_inr_lpa"] = item_copy.get("package_inr_lpa") or pkg_val
        _, item_copy["package_display"] = _resolve_regional_package_display(item_copy.get("package_display") or "", item_copy.get("role", ""), item_copy.get("company", ""), item_copy.get("feed_type", feed_type if "feed_type" in locals() else ""), item_copy.get("location", ""))

        posted_ts = item_copy.get("date_posted_ts", 0)
        diff_days = max(0, (now_ts - posted_ts) // 86400) if (posted_ts and posted_ts > 100000) else 0
        item_copy["date_posted_str"] = _format_relative_age(posted_ts, now_ts)
        item_copy["days_ago"] = diff_days

        processed_items.append(item_copy)

    apply_vip_latest_feed_lock(processed_items, user_is_paid=user_is_paid, user_is_logged_in=user_is_logged_in)

    return {
        "total": total_count,
        "items": processed_items,
        "categories": all_categories,
        "feed_type": feed_type,
        "sort_by": sort_by
    }


def format_compact_location(raw_loc: str, preferred_locs: list = None) -> str:
    """Collapse massive multi-country lists (e.g. 200+ countries) into clean, crisp labels."""
    s = (raw_loc or "").strip()
    if not s:
        return "Remote / Hybrid"
    parts = [p.strip() for p in re.split(r"[,;]+", s) if p.strip()]
    if len(parts) <= 2 and len(s) <= 44:
        return s

    # Clean up repetitive 'Remote in ' prefixes to extract clean region/country names
    cleaned = [re.sub(r"^remote\s+in\s+", "", p, flags=re.IGNORECASE).strip() for p in parts]
    pref_set = [p.lower() for p in (preferred_locs or []) if p]
    highlights = []
    # Prioritize user's preferred hubs or major markets first
    key_hubs = pref_set + ["india", "bengaluru", "chennai", "hyderabad", "pune", "usa", "united states", "austin", "uk", "united kingdom", "london", "germany", "canada", "singapore", "europe", "americas"]
    for c in cleaned:
        cl = c.lower()
        if any(h in cl or cl in h for h in key_hubs):
            disp = "USA" if cl in ("united states", "usa") else ("UK" if cl in ("united kingdom", "uk") else c)
            if disp not in highlights:
                highlights.append(disp)
            if len(highlights) >= 2:
                break

    if not highlights:
        highlights = [c for c in cleaned[:2] if len(c) <= 18]

    is_remote = "remote" in s.lower() or "home based" in s.lower()
    prefix = "Remote • " if is_remote else ""
    count_label = f"{len(parts)} Locations"
    if highlights:
        return f"{prefix}{count_label} ({', '.join(highlights)})"
    return f"{prefix}{count_label} (Global)"

def _interleave_diverse_freshness_feed(items: List[Dict[str, Any]], now_ts: int) -> List[Dict[str, Any]]:
    """Order jobs strictly newest-day-bucket first while balancing IT & Non-IT domains and companies."""
    if len(items) <= 1:
        return items

    domain_order = [
        "business_ops",
        "software",
        "finance_quant",
        "core_engineering",
        "product_design",
        "ai_data",
    ]
    day_buckets: Dict[int, List[Dict[str, Any]]] = {}
    for it in items:
        pts = int(it.get("date_posted_ts") or 0)
        age_d = max(0, (now_ts - pts) // 86400) if pts > 100000 else 30
        day_buckets.setdefault(age_d, []).append(it)

    ordered: List[Dict[str, Any]] = []
    for age_d in sorted(day_buckets.keys()):
        bucket = day_buckets[age_d]
        bucket.sort(key=lambda x: x.get("date_posted_ts", 0), reverse=True)
        pools: Dict[str, List[Dict[str, Any]]] = {d: [] for d in domain_order}
        for it in bucket:
            pools[_classify_domain_bucket(it)].append(it)

        last_company = ""
        while any(pools.values()):
            progressed = False
            for d in domain_order:
                q = pools[d]
                if not q:
                    continue
                pick_idx = 0
                for idx in range(min(len(q), 6)):
                    comp = (q[idx].get("company") or "").strip().lower()
                    if comp and comp != last_company:
                        pick_idx = idx
                        break
                chosen = q.pop(pick_idx)
                last_company = (chosen.get("company") or "").strip().lower()
                ordered.append(chosen)
                progressed = True
            if not progressed:
                break
    return ordered


def _get_fast_country_tokens(user_country: str) -> Tuple[str, ...]:
    c = (user_country or "").strip().lower()
    if not c or c in ("all", "any", "worldwide"):
        return ()
    if c in ("in", "india"):
        return ("india", "bengaluru", "bangalore", "chennai", "hyderabad", "pune", "mumbai", "delhi", "gurgaon", "gurugram", "noida", "kolkata")
    if c in ("us", "usa", "united states"):
        return ("united states", "usa", ", us", "san francisco", "new york", "seattle", "austin", "boston", "chicago")
    if c in ("uk", "gb", "united kingdom"):
        return ("united kingdom", "london", ", uk", "manchester", "edinburgh")
    if c in ("de", "germany"):
        return ("germany", "berlin", "munich", "frankfurt")
    if c in ("ca", "canada"):
        return ("canada", "toronto", "vancouver", "montreal")
    if c in ("sg", "singapore"):
        return ("singapore",)
    if c in ("au", "australia"):
        return ("australia", "sydney", "melbourne")
    return (c,)


def _build_signed_in_free_mixed_feed(
    items: List[Dict[str, Any]],
    now_ts: int,
    user_country: str = "",
    shuffle_seed: str = "",
) -> List[Dict[str, Any]]:
    """For Free & guest users browsing without search/resume: prioritize location & freshness
    so every 15 cards highlight 9 Latest (Just Now / Yesterday / 2 days ago prioritized) + 6 fresher Free (5+d) jobs.
    """
    if len(items) <= 1:
        return items

    country_tokens = _get_fast_country_tokens(user_country)

    pro_tiers: Tuple[List[Dict[str, Any]], List[Dict[str, Any]], List[Dict[str, Any]]] = ([], [], [])
    free_tiers: Tuple[List[Dict[str, Any]], List[Dict[str, Any]], List[Dict[str, Any]]] = ([], [], [])

    for it in items:
        pts = int(it.get("date_posted_ts") or 0)
        is_pro = (pts <= 100000) or (((now_ts - pts) // 86400) <= VIP_LATEST_FEED_MAX_DAYS)
        loc_low = (it.get("location") or "").lower()
        tier = 2
        if country_tokens and any(tok in loc_low for tok in country_tokens):
            tier = 0
        elif "remote" in loc_low or "worldwide" in loc_low or "anywhere" in loc_low:
            tier = 1
        (pro_tiers[tier] if is_pro else free_tiers[tier]).append(it)

    rng = random.Random(f"{user_country.lower()}|{shuffle_seed or (now_ts // 900)}")

    def _order_pro_pool(tiers: Tuple[List[Dict[str, Any]], List[Dict[str, Any]], List[Dict[str, Any]]]) -> List[Dict[str, Any]]:
        out: List[Dict[str, Any]] = []
        for t in tiers:
            if not t:
                continue
            by_age: Dict[int, List[Dict[str, Any]]] = {0: [], 1: [], 2: [], 3: [], 4: [], 5: []}
            for x in t:
                pts_x = int(x.get("date_posted_ts") or 0)
                age_x = max(0, (now_ts - pts_x) // 86400) if pts_x > 100000 else 5
                by_age[min(5, age_x)].append(x)
            for age_key in (0, 1, 2, 3, 4, 5):
                grp = by_age[age_key]
                if grp:
                    rng.shuffle(grp)
                    out.extend(grp)
        return out

    def _order_free_pool(tiers: Tuple[List[Dict[str, Any]], List[Dict[str, Any]], List[Dict[str, Any]]]) -> List[Dict[str, Any]]:
        out: List[Dict[str, Any]] = []
        for t in tiers:
            if not t:
                continue
            recent, mid, older = [], [], []
            for x in t:
                pts_x = int(x.get("date_posted_ts") or 0)
                age_x = max(0, (now_ts - pts_x) // 86400) if pts_x > 100000 else 30
                if age_x <= 7:
                    recent.append(x)
                elif age_x <= 14:
                    mid.append(x)
                else:
                    older.append(x)
            recent.sort(key=lambda x: int(x.get("date_posted_ts") or 0), reverse=True)
            mid.sort(key=lambda x: int(x.get("date_posted_ts") or 0), reverse=True)
            older.sort(key=lambda x: int(x.get("date_posted_ts") or 0), reverse=True)
            for grp in (recent, mid, older):
                if grp:
                    out.extend(grp)
        return out

    pro_q = _order_pro_pool(pro_tiers)
    free_q = _order_free_pool(free_tiers)

    result: List[Dict[str, Any]] = []
    pi = 0
    fi = 0
    total_len = len(pro_q) + len(free_q)

    # First 15: 9 Latest (Just Now / Yesterday / 2d first) + 6 Free, keeping slot 0 as Latest & slot 1 as clickable Free
    first_flags = [True] + [False] + [True] * 8 + [False] * 5
    tail_flags = first_flags[2:]
    rng.shuffle(tail_flags)
    first_flags = [True, False] + tail_flags

    # Subsequent +5 Show More blocks stay freshness-rich (3 Latest + 2 Free)
    sub_patterns = (
        [True] * 3 + [False] * 2,
        [True] * 3 + [False] * 2,
        [True] * 3 + [False] * 2,
    )

    def _take(want_pro: bool) -> Dict[str, Any]:
        nonlocal pi, fi
        if want_pro and pi < len(pro_q):
            item = pro_q[pi]
            pi += 1
            return item
        if not want_pro and fi < len(free_q):
            item = free_q[fi]
            fi += 1
            return item
        if fi < len(free_q):
            item = free_q[fi]
            fi += 1
            return item
        item = pro_q[pi]
        pi += 1
        return item

    for want_pro in first_flags:
        if len(result) >= total_len:
            break
        result.append(_take(want_pro))

    block_idx = 0
    while len(result) < total_len:
        flags = list(sub_patterns[block_idx % 3])
        rng.shuffle(flags)
        for want_pro in flags:
            if len(result) >= total_len:
                break
            result.append(_take(want_pro))
        block_idx += 1

    return result


def omni_search_all_feeds(
    query: str = "",
    category: str = "All",
    location: str = "all",
    min_package_lpa: float = 0.0,
    work_mode: str = "all",
    contract_type: str = "all",
    skills: Optional[List[str]] = None,
    match_resume: bool = False,
    target_role: Optional[str] = None,
    max_days: int = 0,
    sort_by: str = "best_match",
    limit: int = 15,
    offset: int = 0,
    user_is_paid: bool = False,
    user_is_logged_in: bool = True,
    user_country: str = "",
    feed_nonce: str = "",
    experience_years: Optional[int] = None
) -> Dict[str, Any]:
    """High-speed unified discovery engine querying across live corporate portals & curated feeds
    with newest-first global IT + Non-IT domain diversity, precision location filtering, and resume matching.
    """
    # 1. Aggregate listings from live direct ATS boards, curated feeds & local datasets
    combined_items = []
    seen_urls: Dict[str, int] = {}
    seen_role_keys: Dict[Tuple[str, str], int] = {}

    ecu = _get_feed_ecu_config()
    enabled_map = ecu.get("enabled_feeds", {})
    for ft in ["corporate_live", "internships", "aiml", "entrylevel"]:
        if not enabled_map.get(ft, True):
            continue
        feed_items = get_feed_data(ft)
        for item in feed_items:
            url = item.get("url")
            if not url:
                continue
            if not item.get("feed_type"):
                item["feed_type"] = ft
            role_key = ((item.get("company") or "").strip().lower(), (item.get("role") or "").strip().lower())
            if url in seen_urls:
                prev_idx = seen_urls[url]
                if (item.get("date_posted_ts") or 0) > (combined_items[prev_idx].get("date_posted_ts") or 0):
                    combined_items[prev_idx] = item
                continue
            if role_key[0] and role_key[1] and role_key in seen_role_keys:
                prev_idx = seen_role_keys[role_key]
                if (item.get("date_posted_ts") or 0) > (combined_items[prev_idx].get("date_posted_ts") or 0):
                    combined_items[prev_idx] = item
                continue
            idx = len(combined_items)
            seen_urls[url] = idx
            if role_key[0] and role_key[1]:
                seen_role_keys[role_key] = idx
            combined_items.append(item)

    # Supplement with local verified direct corporate listings (rich India + global openings)
    extra_corporate = load_local_corporate_jobs()
    for item in extra_corporate:
        url = item.get("url")
        if url and url not in seen_urls:
            seen_urls[url] = len(combined_items)
            combined_items.append(item)

    if not combined_items:
        return {"total": 0, "items": [], "limit": limit, "offset": offset, "query": query}

    now_ts = int(time.time())

    # 2. Extract potential compensation package queries (e.g. '7-12 LPA', '7 LPA', '$90,000')
    clean_query = (query or "").strip()
    range_match = re.search(r'(\d+(?:\.\d+)?)\s*(?:-|to)\s*(\d+(?:\.\d+)?)\s*(?:lpa|lakh|lac)', clean_query, re.IGNORECASE)
    if range_match:
        try:
            detected_lpa = float(range_match.group(1))
            if detected_lpa > min_package_lpa:
                min_package_lpa = detected_lpa
        except (ValueError, TypeError):
            pass
        text_query = re.sub(r'(\d+(?:\.\d+)?)\s*(?:-|to)\s*(\d+(?:\.\d+)?)\s*(?:lpa|lakh|lac)', '', clean_query, flags=re.IGNORECASE).strip()
    else:
        lpa_match = re.search(r'(\d+(?:\.\d+)?)\s*(?:lpa|lakh|lac)', clean_query, re.IGNORECASE)
        if lpa_match:
            try:
                detected_lpa = float(lpa_match.group(1))
                if detected_lpa > min_package_lpa:
                    min_package_lpa = detected_lpa
            except (ValueError, TypeError):
                pass
            text_query = re.sub(r'(\d+(?:\.\d+)?)\s*(?:lpa|lakh|lac)', '', clean_query, flags=re.IGNORECASE).strip()
        else:
            usd_match = re.search(r'(?:\$\s*(\d[\d,]*(?:\.\d+)?)\s*(?:k|usd)?|(\d[\d,]*(?:\.\d+)?)\s*(?:k|usd))', clean_query, re.IGNORECASE)
            if usd_match:
                try:
                    num_str = (usd_match.group(1) or usd_match.group(2) or "").replace(",", "")
                    raw_num = float(num_str) if num_str else 0.0
                    usd_val = raw_num * 1000 if (raw_num < 1000 or "k" in clean_query.lower()) else raw_num
                    converted_lpa = round(usd_val / 8000.0, 1)
                    if converted_lpa > min_package_lpa:
                        min_package_lpa = min(converted_lpa, 15.0)
                except (ValueError, TypeError):
                    pass
                text_query = re.sub(r'(?:\$\s*\d[\d,]*(?:\.\d+)?\s*(?:k|usd)?|\d[\d,]*(?:\.\d+)?\s*(?:k|usd))', '', clean_query, flags=re.IGNORECASE).strip()
            else:
                text_query = clean_query

    _stop = {"and", "or", "for", "the", "in", "at", "of", "to", "with", "a", "an", "&", "-", "/"}
    q_tokens = [t.lower().strip() for t in text_query.split() if t.strip() and t.lower().strip() not in _stop]
    clean_skills = [s.strip().lower() for s in skills if s and s.strip()] if skills else []
    role_tokens = [t.lower().strip() for t in target_role.split() if len(t.strip()) >= 2 and t.lower().strip() not in _stop] if target_role else []
    full_role_phrase = (target_role or text_query or "").strip().lower()

    loc_list = [l.strip() for l in str(location or "").split(",") if l.strip() and l.strip().lower() not in ["all", "any", "any location", "all locations", "all countries", "worldwide"]]
    has_specific_loc = len(loc_list) > 0

    def _matches_any_loc(item_obj):
        return any(matches_country_filter(item_obj, loc_tok) for loc_tok in loc_list)

    # 3. Filter across combined items
    scored_items = []
    for item in combined_items:
        # Freshness / Date filter (Last 1, 2, 7, 10, 30 days)
        if max_days and max_days > 0:
            pts = item.get("date_posted_ts", 0)
            if pts and pts > 100000:
                age_d = max(0, (now_ts - pts) // 86400)
                if age_d > max_days:
                    continue

        # Multi-Location filter: match ANY of the candidate's preferred cities/countries
        if has_specific_loc:
            if not _matches_any_loc(item):
                continue

        role_haystack = (item.get('role') or '').lower()
        title_haystack = f"{role_haystack} {(item.get('category') or '').lower()} {' '.join(item.get('skills', [])).lower()}"
        haystack = f"{item.get('company', '')} {title_haystack} {item.get('location', '')} {item.get('description', '')}".lower()

        # Structured + Title-based Experience Level Filter
        if experience_years is not None:
            struct_min_exp = item.get("min_exp") or item.get("experience_years")
            struct_max_exp = item.get("max_exp")
            if struct_min_exp is not None:
                try:
                    if int(struct_min_exp) > experience_years + 1:
                        continue
                except (ValueError, TypeError):
                    pass
            if struct_max_exp is not None:
                try:
                    if int(struct_max_exp) < experience_years:
                        continue
                except (ValueError, TypeError):
                    pass

            if experience_years <= 1:
                if re.search(r"\b(senior|sr\.?|staff|principal|lead|director|vp|vice president|head of|chief|architect|manager|mgr|iii|iv|v)\b", role_haystack):
                    continue
            elif 2 <= experience_years <= 4:
                if re.search(r"\b(staff|principal|director|vp|vice president|head of|chief)\b", role_haystack):
                    continue
            elif experience_years >= 5:
                if re.search(r"\b(intern|internship|trainee|new grad|fresher)\b", role_haystack):
                    continue

        # Bidirectional domain mismatch guard: keep Tech vs Finance/Accounts/Ops/HR searches clean
        combined_search_tokens = q_tokens + role_tokens
        is_tech_search = any(t in combined_search_tokens for t in ["software", "engineer", "developer", "backend", "frontend", "fullstack", "full", "stack", "devops", "cloud", "data", "ml", "ai", "sde", "swe", "android", "ios", "python", "java", "react"])
        is_finance_nontech_search = any(t in combined_search_tokens for t in ["finance", "financial", "account", "accounts", "accountant", "accounting", "ca", "chartered", "audit", "tax", "banking", "treasury", "payroll", "hr", "human", "recruiter", "marketing", "sales", "operations", "supply", "logistics"]) and not is_tech_search
        if is_tech_search:
            explicitly_wants_nontech = any(t in combined_search_tokens for t in ["assistant", "legal", "counsel", "treasury", "risk", "sales", "account", "recruiter", "hr", "crm", "operations", "marketing", "finance"])
            if not explicitly_wants_nontech and re.search(r"\b(executive assistant|legal|counsel|treasury|risk|account executive|sales|recruiter|human resources|crm operations|consumer operations|field operations|payroll|accountant)\b", role_haystack):
                continue
        elif is_finance_nontech_search:
            if re.search(r"\b(devops|kubernetes|frontend developer|backend developer|fullstack developer|ios developer|android developer|firmware|embedded systems)\b", role_haystack):
                continue

        # Token & Skills matching (Strict Role-First + Skill Boost)
        item_score = 0
        if match_resume:
            matched_skills = [s for s in clean_skills if s in haystack]
            matched_role = [t for t in role_tokens if t in title_haystack] if role_tokens else []
            matched_q = [t for t in q_tokens if t in title_haystack] if q_tokens else []
            has_role_constraint = bool(role_tokens or q_tokens)
            if has_role_constraint:
                # Require role/title token overlap OR strong multi-skill overlap (prevent 1-keyword unrelated Principal/DevOps leaks)
                if len(matched_role) == 0 and len(matched_q) == 0 and len(matched_skills) < 2:
                    continue
            elif clean_skills and len(matched_skills) == 0:
                continue
            phrase_bonus = 120 if (full_role_phrase and len(full_role_phrase) >= 4 and full_role_phrase in role_haystack) else 0
            item_score = phrase_bonus + (len(matched_role) * 60) + (len(matched_q) * 60) + (len(matched_skills) * 16)
        elif q_tokens:
            title_hits = sum(1 for token in q_tokens if token in title_haystack)
            if title_hits == 0:
                continue
            full_hits = sum(1 for token in q_tokens if token in haystack)
            min_required = len(q_tokens) if len(q_tokens) <= 2 else max(2, int(len(q_tokens) * 0.6))
            if full_hits < min_required:
                continue
            item_score = (title_hits * 30) + (full_hits * 10)
        else:
            item_score = 10

        if experience_years is not None and experience_years <= 1:
            if item.get("feed_type") in ("entrylevel", "internships") or re.search(r"\b(junior|jr\.?|entry|associate|graduate|new grad|intern|i|1)\b", role_haystack):
                item_score += 20

        # Category filter
        item_cat = (item.get("category") or "").lower()
        if category and category.lower() not in ["all", "any"]:
            cat_target = category.lower()
            if cat_target in ["tech", "software"]:
                if not any(k in item_cat for k in ["software", "tech", "engineering"]):
                    continue
            elif cat_target in ["ai", "data"]:
                if not any(k in item_cat for k in ["ai", "ml", "data", "machine learning"]):
                    continue
            elif cat_target == "quant":
                if "quant" not in item_cat:
                    continue
            elif cat_target != item_cat:
                continue

        # Work mode filter
        if work_mode and work_mode.lower() not in ["all", "any"]:
            wm = work_mode.lower()
            loc_lower = (item.get("location") or "").lower()
            is_remote = "remote" in loc_lower or "anywhere" in loc_lower or "worldwide" in loc_lower
            if wm == "remote" and not is_remote:
                continue
            elif wm == "hybrid" and "hybrid" not in loc_lower:
                continue
            elif wm == "onsite" and is_remote:
                continue

        # Contract type filter
        if contract_type and contract_type.lower() not in ["all", "any"]:
            ct = contract_type.lower()
            role_lower = (item.get("role") or "").lower()
            is_intern = item.get("feed_type") == "internships" or any(k in role_lower for k in ["intern", "co-op", "trainee", "fellowship"])
            is_contract = "contract" in role_lower or "freelance" in role_lower
            if ct in ["intern", "internship"] and not is_intern:
                continue
            elif ct in ["contract", "temporary"] and not is_contract:
                continue
            elif ct in ["full-time", "fulltime"] and is_intern:
                continue

        # Minimum package check
        if min_package_lpa > 0.0:
            item_pkg = item.get("package_inr_lpa")
            if item_pkg is None:
                item_pkg, _ = estimate_job_package(
                    item.get("role", ""),
                    item.get("company", ""),
                    item.get("feed_type", ""),
                    item.get("location", "")
                )
        
            if item_pkg < max(0.0, min_package_lpa - 1.0):
                continue

        item_dict = dict(item)
        item_dict["_match_score"] = item_score
        scored_items.append(item_dict)

    filtered = scored_items

    def _passes_exp_guard(role_str: str) -> bool:
        if experience_years is None:
            return True
        if experience_years <= 1:
            return not re.search(r"\b(senior|sr\.?|staff|principal|lead|director|vp|vice president|head of|chief|architect|manager|mgr|iii|iv|v)\b", role_str)
        if 2 <= experience_years <= 4:
            return not re.search(r"\b(staff|principal|director|vp|vice president|head of|chief)\b", role_str)
        if experience_years >= 5:
            return not re.search(r"\b(intern|internship|trainee|new grad|fresher)\b", role_str)
        return True

    def _passes_domain_guard(role_str: str) -> bool:
        c_toks = q_tokens + role_tokens
        wants_tech = any(t in c_toks for t in ["software", "engineer", "developer", "backend", "frontend", "fullstack", "devops", "cloud", "data", "ml", "ai", "sde", "swe", "android", "ios", "python", "java", "react"])
        wants_fin = any(t in c_toks for t in ["finance", "financial", "account", "accounts", "accountant", "accounting", "ca", "chartered", "audit", "tax", "banking", "treasury", "payroll", "hr", "marketing", "sales", "operations"]) and not wants_tech
        if wants_tech and not any(t in c_toks for t in ["assistant", "legal", "counsel", "treasury", "risk", "sales", "account", "recruiter", "hr", "operations", "marketing", "finance"]):
            if re.search(r"\b(executive assistant|legal|counsel|treasury|risk|account executive|sales|recruiter|human resources|crm operations|consumer operations|field operations|payroll|accountant)\b", role_str):
                return False
        elif wants_fin:
            if re.search(r"\b(devops|kubernetes|frontend developer|backend developer|fullstack developer|ios developer|android developer|firmware|embedded systems)\b", role_str):
                return False
        return True

    # 4. Controlled Enrichment (Preserve user's Location, Experience & Role Domain first)
    is_broadened = False
    fallback_note = ""
    if (match_resume or role_tokens or q_tokens) and len(filtered) < 8:
        seen_urls_fb = {it.get("url") for it in filtered if it.get("url")}
        role_pool = role_tokens or q_tokens
        skill_pool = clean_skills
        tier1_matches = []
        for item in combined_items:
            u = item.get("url")
            if not u or u in seen_urls_fb:
                continue
            if has_specific_loc and not _matches_any_loc(item):
                continue
            r_low = (item.get("role") or "").lower()
            if not _passes_exp_guard(r_low) or not _passes_domain_guard(r_low):
                continue
            t_hay = f"{r_low} {(item.get('category') or '').lower()} {' '.join(item.get('skills', [])).lower()}"
            r_hits = sum(1 for tok in role_pool if tok in t_hay) if role_pool else 0
            s_hits = sum(1 for sk in skill_pool if sk in (t_hay + " " + (item.get("description") or "").lower())) if skill_pool else 0
            if (role_pool and r_hits > 0) or (not role_pool and s_hits > 0):
                it_copy = dict(item)
                it_copy["_match_score"] = (r_hits * 45) + (s_hits * 14)
                tier1_matches.append(it_copy)
        tier1_matches.sort(key=lambda x: (x.get("_match_score", 0), x.get("date_posted_ts", 0)), reverse=True)
        for bm in tier1_matches:
            if bm.get("url") not in seen_urls_fb:
                seen_urls_fb.add(bm.get("url"))
                filtered.append(bm)
                is_broadened = True
            if len(filtered) >= 20:
                break

    # 5. Last-Resort Role-Faithful Expansion (Only if still < 3 results; NEVER drop role domain or experience seniority)
    if len(filtered) < 3:
        is_broadened = True
        seen_urls_fb = {it.get("url") for it in filtered if it.get("url")}
        role_pool = role_tokens or q_tokens or clean_skills
        broad_role_matches = []
        for item in combined_items:
            u = item.get("url")
            if not u or u in seen_urls_fb:
                continue
            r_low = (item.get("role") or "").lower()
            if not _passes_exp_guard(r_low) or not _passes_domain_guard(r_low):
                continue
            t_hay = f"{r_low} {(item.get('category') or '').lower()} {' '.join(item.get('skills', [])).lower()}"
            hits = sum(1 for tok in role_pool if tok in t_hay) if role_pool else 1
            if hits > 0:
                it_copy = dict(item)
                it_copy["_match_score"] = hits * 18
                broad_role_matches.append(it_copy)
        broad_role_matches.sort(key=lambda x: (x.get("_match_score", 0), x.get("date_posted_ts", 0)), reverse=True)
        for bm in broad_role_matches:
            if bm.get("url") not in seen_urls_fb:
                filtered.append(bm)
                seen_urls_fb.add(bm.get("url"))
            if len(filtered) >= 12:
                break
        if len(filtered) == 0:
            for item in combined_items:
                u = item.get("url")
                if not u or u in seen_urls_fb:
                    continue
                r_low = (item.get("role") or "").lower()
                if not _passes_exp_guard(r_low):
                    continue
                it_copy = dict(item)
                it_copy["_match_score"] = 5
                filtered.append(it_copy)
                seen_urls_fb.add(u)
                if len(filtered) >= 10:
                    break

    if is_broadened:
        fallback_note = "Showing closest direct openings matching your target role, experience level, and selected regions."

    # 5. Free Jobs Filter (older than 5 days so links are unlocked for free users) & Sorting
    clean_sort = (sort_by or "best_match").strip().lower()
    if clean_sort == "free_jobs":
        free_filtered = []
        for x in filtered:
            pts = x.get("date_posted_ts", 0)
            age_d = max(0, (now_ts - pts) // 86400) if (pts and pts > 100000) else 0
            if age_d > 4:
                free_filtered.append(x)
        filtered = free_filtered

    # Ensure package_inr_lpa is populated for package sorting
    if clean_sort in ("package_desc", "package_asc"):
        for x in filtered:
            if x.get("package_inr_lpa") is None:
                pv, _ = estimate_job_package(x.get("role", ""), x.get("company", ""), x.get("feed_type", ""))
                x["package_inr_lpa"] = pv

    if clean_sort == "latest":
        filtered.sort(key=lambda x: x.get("date_posted_ts", 0), reverse=True)
    elif clean_sort == "oldest":
        filtered.sort(key=lambda x: x.get("date_posted_ts", 0), reverse=False)
    elif clean_sort == "package_desc":
        filtered.sort(key=lambda x: (float(x.get("package_inr_lpa") or 0), x.get("date_posted_ts", 0)), reverse=True)
    elif clean_sort == "package_asc":
        filtered.sort(key=lambda x: (float(x.get("package_inr_lpa") or 0), -x.get("date_posted_ts", 0)), reverse=False)
    elif clean_sort == "free_jobs":
        filtered.sort(key=lambda x: (x.get("_match_score", 0), x.get("date_posted_ts", 0)), reverse=True)
    elif match_resume or q_tokens:
        filtered.sort(key=lambda x: (x.get("_match_score", 0), x.get("date_posted_ts", 0)), reverse=True)
    elif clean_sort == "best_match" and (not category or category.lower() in ("all", "any")):
        if not user_is_paid:
            filtered = _build_signed_in_free_mixed_feed(
                filtered,
                now_ts,
                user_country=user_country,
                shuffle_seed=feed_nonce,
            )
    
        else:
            filtered = _interleave_diverse_freshness_feed(filtered, now_ts)
    else:
        filtered.sort(key=lambda x: x.get("date_posted_ts", 0), reverse=True)

    total_count = len(filtered)
    page_slice = filtered[offset : offset + limit]

    # 6. Hydrate display package metadata (clean without rupee symbols)
    processed_items = []
    for item in page_slice:
        item_copy = dict(item)
        loc = item_copy.get("location")
        if not loc and item_copy.get("locations_list"):
            loc = ", ".join([str(c).title() for c in item_copy.get("locations_list") if c])
        compact_loc = format_compact_location(loc, loc_list)
        if has_specific_loc and loc and not _matches_any_loc({"location": loc, "locations_list": []}):
            compact_loc = f"{loc_list[0].title()} / {compact_loc}"
        item_copy["location"] = compact_loc
        pkg_val, pkg_disp = estimate_job_package(item_copy.get("role", ""), item_copy.get("company", ""), item_copy.get("feed_type", ""), compact_loc or loc)
        # clean global salary resolution



        item_copy["package_inr_lpa"] = item_copy.get("package_inr_lpa") or pkg_val
        _, item_copy["package_display"] = _resolve_regional_package_display(item_copy.get("package_display") or "", item_copy.get("role", ""), item_copy.get("company", ""), item_copy.get("feed_type", feed_type if "feed_type" in locals() else ""), item_copy.get("location", ""))

        posted_ts = item_copy.get("date_posted_ts", 0)
        diff_days = max(0, (now_ts - posted_ts) // 86400) if (posted_ts and posted_ts > 100000) else 0
        item_copy["date_posted_str"] = f"{diff_days}d ago" if diff_days > 0 else "Today"
        item_copy["days_ago"] = diff_days
        raw_m = float(item_copy.get("_match_score") or 0)
        item_copy["match_score"] = min(98, max(58, int(60 + raw_m * 0.6))) if (match_resume or raw_m > 0) else 75
        if not user_is_paid and offset == 0:
            item_copy["_orig_url_sample"] = item_copy.get("url", "")

        processed_items.append(item_copy)

    apply_vip_latest_feed_lock(processed_items, user_is_paid=user_is_paid, user_is_logged_in=user_is_logged_in)

    def _mask_locked_item(d: dict, logged_in: bool):
        label = "Pro Members Only" if logged_in else "Sign up free to view"
        d["url"] = "#unlock-vip" if logged_in else "#signup-required"
        d["is_auth_locked"] = not logged_in
        d["is_locked"] = True
        d["role"] = "Locked Role Opening"
        d["title"] = "Locked Role Opening"
        d["package_display"] = label
        d["package_inr_lpa"] = None
        d["location"] = label
        d["locations_list"] = []
        d["description"] = ""
        d["skills"] = []

    # Free tier limit: exactly 10 direct corporate jobs unlocked per query/resume match.
    # Jobs 11+ (and all offset > 0 pages) are masked on the server so titles/salaries/URLs are never leaked in JSON.
    free_limit = 10
    if not user_is_paid:
        if offset == 0:
            for i, item_copy in enumerate(processed_items):
                orig_sample_url = str(item_copy.pop("_orig_url_sample", "") or "")
                if i < free_limit and orig_sample_url.startswith(("http://", "https://")):
                    item_copy["url"] = orig_sample_url
                    item_copy["is_auth_locked"] = False
                    item_copy["is_locked"] = False
                    item_copy["is_free_sample"] = True
                else:
                    _mask_locked_item(item_copy, user_is_logged_in)
        else:
            for item_copy in processed_items:
                item_copy.pop("_orig_url_sample", None)
                _mask_locked_item(item_copy, user_is_logged_in)
    else:
        for item_copy in processed_items:
            item_copy.pop("_orig_url_sample", None)

    # 7. Fetch external / LinkedIn postings when matching resume (or on initial search)
    external_jobs = []
    if offset == 0:
        try:
            from core.job_engine import query_linkedin_jobs
            li_query = (target_role or "").strip()
            if not li_query and clean_skills:
                li_query = " ".join(clean_skills[:2])
            if not li_query:
                li_query = (query or "").strip() or "Software Engineer"
            li_loc = loc_list[0] if has_specific_loc else "India"
            raw_li = query_linkedin_jobs(li_query, location=li_loc, limit=16, start=0)
            if len(raw_li) < 10:
                broad_q = clean_skills[0] if clean_skills else "Engineer"
                more_li = query_linkedin_jobs(broad_q, location="India", limit=16, start=0)
                seen_li = {x.get("url") for x in raw_li}
                for ml in more_li:
                    if ml.get("url") not in seen_li:
                        raw_li.append(ml)
                        seen_li.add(ml.get("url"))
            for li_idx, lj in enumerate(raw_li):
                lj_copy = dict(lj)
                lj_copy["role"] = lj_copy.get("title") or "External Opening"
                lj_copy["portal_provider"] = "LinkedIn (Unofficial)"
                lj_copy["date_posted_str"] = lj_copy.get("posted_at") or "Recent"
                if not user_is_paid and li_idx >= 10:
                    _mask_locked_item(lj_copy, user_is_logged_in)
                else:
                    lj_copy["is_auth_locked"] = False
                    lj_copy["is_locked"] = False
                external_jobs.append(lj_copy)
        except Exception as li_err:
            print(f"[OMNI] LinkedIn external fetch note: {li_err}")

    return {
        "total": total_count,
        "items": processed_items,
        "external_jobs": external_jobs,
        "limit": limit,
        "offset": offset,
        "query": query,
        "min_package_lpa": min_package_lpa,
        "is_broadened": is_broadened,
        "fallback_note": fallback_note
    }


def get_latest_showcase_feed(
    query: str = "",
    provider_filter: str = "all",
    limit: int = 20,
    offset: int = 0,
    user_is_paid: bool = False,
    user_is_logged_in: bool = False
) -> Dict[str, Any]:
    """Return newest-first multi-source jobs (Hiring.cafe-style homepage strip) with infinite modulo cycling."""
    now_ts = int(time.time())
    combined: List[Dict[str, Any]] = []
    seen_urls = set()

    ecu = _get_feed_ecu_config()
    enabled_map = ecu.get("enabled_feeds", {})
    for ft in ["corporate_live", "internships", "aiml", "entrylevel"]:
        if not enabled_map.get(ft, True):
            continue
        for item in get_feed_data(ft):
            u = item.get("url")
            if not u or u in seen_urls:
                continue
            seen_urls.add(u)
            combined.append(item)

    for item in load_local_corporate_jobs():
        u = item.get("url")
        if u and u not in seen_urls:
            seen_urls.add(u)
            combined.append(item)

    q_low = (query or "").strip().lower()
    p_low = (provider_filter or "all").strip().lower()

    filtered = []
    for it in combined:
        if p_low not in ("all", ""):
            prov = (it.get("provider") or "").lower()
            if p_low not in prov:
                continue
        if q_low:
            hay = f"{it.get('role', '')} {it.get('company', '')} {it.get('location', '')} {it.get('category', '')} {it.get('provider', '')}".lower()
            if not all(tok in hay for tok in q_low.split()):
                continue
        filtered.append(it)

    # Respect admin-configured max showcase job age window (default 90 days)
    max_age_sec = int(_get_feed_ecu_config().get("max_job_age_days") or 90) * 86400
    fresh_only = [
        it for it in filtered
        if int(it.get("date_posted_ts") or 0) > 100000
        and 0 <= (now_ts - int(it.get("date_posted_ts") or 0)) <= max_age_sec
    ]
    if not fresh_only and combined:
        fresh_only = [
            it for it in combined
            if int(it.get("date_posted_ts") or 0) > 100000
            and 0 <= (now_ts - int(it.get("date_posted_ts") or 0)) <= max_age_sec
        ]

    fresh_only.sort(key=lambda x: x.get("date_posted_ts", 0), reverse=True)

    # Round-robin across ALL domains/categories within 14-day freshness strata so every page covers all domains newest-first
    by_bucket: Dict[str, List[Dict[str, Any]]] = {}
    for it in fresh_only:
        pts_i = int(it.get("date_posted_ts") or 0)
        week_band = max(0, (now_ts - pts_i) // (14 * 86400))
        cat_key = (it.get("category") or it.get("feed_type") or "Corporate").strip().lower()
        bkey = f"{week_band:02d}:{cat_key}"
        by_bucket.setdefault(bkey, []).append(it)

    pool_items: List[Dict[str, Any]] = []
    bands = sorted(set(k.split(":", 1)[0] for k in by_bucket.keys()))
    for band in bands:
        band_keys = [k for k in by_bucket.keys() if k.startswith(band + ":")]
        # Within each 2-week freshness band, cycle cleanly across every domain (Tech, Finance, Marketing, Ops, HR, Design, etc.)
        while band_keys:
            rem = []
            for bk in band_keys:
                lst = by_bucket[bk]
                if lst:
                    pool_items.append(lst.pop(0))
                if lst:
                    rem.append(bk)
            band_keys = rem

    total_count = len(pool_items)
    if total_count == 0:
        return {"total": 0, "items": [], "offset": 0, "limit": limit}

    safe_limit = max(1, min(40, int(limit or 20)))
    safe_offset = max(0, int(offset or 0))
    if safe_offset >= total_count:
        last_page_start = max(0, ((total_count - 1) // safe_limit) * safe_limit)
        safe_offset = last_page_start

    page_slice = pool_items[safe_offset : safe_offset + safe_limit]
    out_items: List[Dict[str, Any]] = []
    for src_orig in page_slice:
        src = dict(src_orig)
        pts = int(src.get("date_posted_ts") or 0)
        # Ensure live showcase displays crisp sub-day ages cleanly
        src["date_posted_str"] = _format_relative_age(pts, now_ts)
        loc_raw = src.get("location") or "Global / Remote"
        src["location"] = format_compact_location(loc_raw)
        loc_low = loc_raw.lower()
        src["work_mode_tag"] = "Remote" if ("remote" in loc_low or "anywhere" in loc_low or "worldwide" in loc_low) else ("Hybrid" if "hybrid" in loc_low else "Onsite")
        role_low = (src.get("role") or "").lower()
        src["contract_tag"] = "Internship" if (src.get("feed_type") == "internships" or "intern" in role_low) else "Full-Time"
        src["provider"] = src.get("provider") or "Direct Portal"
        # Showcase feed keeps every direct company portal link unlocked across endless pages
        src["is_apply_gated"] = False
        out_items.append(src)

    return {
        "total": total_count,
        "items": out_items,
        "offset": offset,
        "limit": safe_limit
    }


def get_feeds_health_report() -> Dict[str, Any]:
    """Return feed inventory counts, enabled flags, custom boards & freshness for Admin Health."""
    now = time.time()
    ecu = _get_feed_ecu_config()
    enabled_map = ecu.get("enabled_feeds", {})
    custom_boards = ecu.get("custom_boards") or []
    feeds = {}
    total_listings = 0
    stale_count = 0
    for ft in ["corporate_live", "internships", "entrylevel", "aiml"]:
        items = _MEMORY_CACHE.get(ft, {}).get("data") or _load_feed_data(ft)
        count = len(items)
        total_listings += count
        last_ts = float(_LAST_SYNC_TIMES.get(ft) or _MEMORY_CACHE.get(ft, {}).get("timestamp") or 0)
        age_sec = int(max(0, now - last_ts)) if last_ts > 0 else -1
        is_stale = (last_ts <= 0) or (age_sec > SYNC_INTERVAL * 3)
        if is_stale:
            stale_count += 1
        is_en = bool(enabled_map.get(ft, True))
        feeds[ft] = {
            "count": count,
            "enabled": is_en,
            "last_sync_ts": last_ts,
            "age_minutes": round(age_sec / 60, 1) if age_sec >= 0 else None,
            "status": "disabled" if not is_en else ("syncing" if _IS_SYNCING else ("healthy" if not is_stale else "stale"))
        }
    return {
        "total_listings": total_listings,
        "feeds_version": _FEEDS_VERSION,
        "is_syncing": _IS_SYNCING,
        "sync_interval_sec": SYNC_INTERVAL,
        "max_job_age_days": ecu.get("max_job_age_days", 90),
        "ats_boards_configured": len(CORPORATE_ATS_BOARDS) + len(custom_boards),
        "custom_boards": [{"provider": b[0], "slug": b[1], "company": b[2]} for b in custom_boards],
        "stale_feeds": stale_count,
        "feeds": feeds
    }


def sync_single_feed_now(feed_type: str) -> Dict[str, Any]:
    if feed_type not in ("corporate_live", "internships", "entrylevel", "aiml"):
        return {"status": "error", "message": "Invalid feed type."}
    threading.Thread(target=_sync_single_feed, args=(feed_type,), daemon=True).start()
    return {"status": "started", "message": f"Synchronizing '{feed_type}' feed in background."}


def add_and_test_custom_ats_board(provider: str, slug: str, company_name: str) -> Dict[str, Any]:
    prov = (provider or "").strip().lower()
    sl = (slug or "").strip().lower()
    comp = (company_name or "").strip()
    if prov not in ("gh", "lv", "ashby") or not sl or not comp:
        return {"status": "error", "message": "Provide provider (gh/lv/ashby), board slug, and company name."}

    fetched = _fetch_single_ats_board((prov, sl, comp))
    if not fetched:
        return {"status": "error", "message": f"No live open roles found at {prov}:{sl}. Verify the company's ATS slug."}

    from core.auth_db import get_db, _update_system_store
    boards = []
    try:
        with get_db() as conn:
            cursor = conn.cursor()
            cursor.execute("SELECT value FROM kv_settings WHERE key = 'custom_ats_boards' LIMIT 1;")
            row = cursor.fetchone()
            if row and row["value"]:
                parsed = json.loads(row["value"])
                if isinstance(parsed, list):
                    boards = parsed
            boards = [b for b in boards if not (b.get("provider") == prov and b.get("slug") == sl)]
            boards.append({"provider": prov, "slug": sl, "company": comp})
            cursor.execute(
                "INSERT INTO kv_settings (key, value) VALUES ('custom_ats_boards', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value;",
                (json.dumps(boards),),
            )
            conn.commit()
        _update_system_store({"custom_ats_boards": boards})
    except Exception as e:
        return {"status": "error", "message": str(e)}

    # Immediately inject verified jobs into live cache & disk so they appear on search/homepage right away
    with _CACHE_LOCK:
        existing = list(_MEMORY_CACHE.get("corporate_live", {}).get("data") or _load_feed_data("corporate_live"))
        seen_u = {x.get("url") for x in existing}
        added = [j for j in fetched if j.get("url") and j["url"] not in seen_u]
        merged = (added + existing)[:MAX_STORED_CORPORATE_LIVE]
        _MEMORY_CACHE["corporate_live"] = {"data": merged, "timestamp": time.time()}
        try:
            with open(os.path.join(CACHE_DIR, "corporate_live_cache.json"), "w", encoding="utf-8") as f:
                json.dump(merged, f)
        except Exception:
            pass
    _bump_feeds_version()
    invalidate_feed_ecu_cache()
    return {"status": "success", "jobs_found": len(fetched), "message": f"Verified {len(fetched)} live postings for {comp} ({prov}:{sl}) and pushed live."}


def remove_custom_ats_board(provider: str, slug: str) -> Dict[str, Any]:
    prov = (provider or "").strip().lower()
    sl = (slug or "").strip().lower()
    from core.auth_db import get_db, _update_system_store
    boards = []
    with get_db() as conn:
        cursor = conn.cursor()
        cursor.execute("SELECT value FROM kv_settings WHERE key = 'custom_ats_boards' LIMIT 1;")
        row = cursor.fetchone()
        if row and row["value"]:
            parsed = json.loads(row["value"])
            if isinstance(parsed, list):
                boards = [b for b in parsed if not (b.get("provider") == prov and b.get("slug") == sl)]
        cursor.execute(
            "INSERT INTO kv_settings (key, value) VALUES ('custom_ats_boards', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value;",
            (json.dumps(boards),),
        )
        conn.commit()
    _update_system_store({"custom_ats_boards": boards})
    invalidate_feed_ecu_cache()
    return {"status": "success", "message": f"Removed custom ATS board {prov}:{sl}."}


def force_admin_sync() -> Dict[str, Any]:
    """Admin-triggered immediate background sync bypassing candidate refresh cooldown."""
    global _LAST_MANUAL_REFRESH_TS
    if _IS_SYNCING:
        return {"status": "already_running", "message": "Background feed sync is already in progress."}
    with _REFRESH_LOCK:
        _LAST_MANUAL_REFRESH_TS = time.time()
    threading.Thread(target=sync_all_feeds_background, daemon=True).start()
    return {"status": "started", "message": "Triggered full corporate ATS & curated feeds resync in background."}
