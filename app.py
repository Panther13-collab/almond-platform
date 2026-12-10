import os
import shutil
import uuid
import csv
import io
import json
import threading
import time
import asyncio
import re
from typing import Optional

from fastapi import FastAPI, File, UploadFile, Form, HTTPException, Body, Query, Request
from fastapi.responses import HTMLResponse, FileResponse, JSONResponse, Response, PlainTextResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
import hmac
import hashlib
import html as html_lib
import secrets
from jinja2 import Environment, FileSystemLoader, select_autoescape

from core.parser import extract_text_from_file, parse_candidate_profile
from core.job_engine import (
    search_matching_jobs, fetch_linkedin_postings, _get_skills_fingerprint,
    get_linkedin_breaker_status, reset_linkedin_breaker
)
from core.pitch_generator import generate_star_pitch, generate_tailored_cover_letter
from core.founder_engine import fetch_hn_founder_jobs
from core.curated_feeds import (
    query_curated_feed, start_curated_feed_scheduler, omni_search_all_feeds,
    trigger_live_refresh, get_feeds_version, get_latest_showcase_feed,
    get_feeds_health_report, force_admin_sync, sync_single_feed_now,
    add_and_test_custom_ats_board, remove_custom_ats_board
)
from core.doc_exporter import (
    export_to_docx, export_to_pdf_async, export_to_csv,
    export_tech_dossier_pdf_async, export_tech_dossier_pdf,
    _export_pdf_pure_python, _export_tech_dossier_pure_python
)
from core.config import Config
from core.auth_db import (
    AUTH_SECRET_KEY,
    signup_user, login_user, is_user_paid, verify_session_token, get_user_profile, update_user_profile_details,
    recover_verified_session, get_recent_contributions, grant_vip_to_email, revoke_vip_from_email,
    add_admin_reply_to_contribution, record_successful_payment, record_contribution_payment,
    get_user_kanban, save_user_kanban_application, sync_full_kanban,
    send_signup_otp, verify_otp_and_signup, login_or_signup_google_user,
    record_page_visit, get_analytics_summary, get_all_users_admin,
    parse_device_hardware, is_bot_or_scanner, get_dynamic_pricing, update_tier_pricing,
    save_candidate_feedback, get_all_candidate_feedback, reply_to_candidate_feedback, get_revenue_analytics, purge_dummy_candidates_admin,
    get_meta_pixel_id, set_meta_pixel_id, record_funnel_event,
    set_recovery_offer, get_recovery_offer, dismiss_recovery_offer,
    FREE_AI_GENERATION_LIMIT, get_ai_quota_status, consume_ai_generation_quota, FREE_RESUME_UPLOAD_LIMIT, consume_resume_upload_quota, get_resume_upload_quota_status,
    get_live_session_journeys, classify_location, delete_user_account, is_dummy_email,
    lookup_ip_geo_sync, backfill_visitor_consent_context, _compute_visitor_hash
)
from core.crm_analytics import (
    log_admin_audit, get_audit_log, get_platform_controls, update_platform_controls,
    stitch_anon_to_user, refresh_candidate_summary_for_user, get_crm_overview,
    get_crm_timeseries, get_crm_locations, get_crm_search_demand, get_crm_revenue_summary,
    get_crm_candidates_paginated, get_crm_candidate_detail, suspend_user_admin,
    force_logout_user_admin, soft_delete_user_admin, restore_user_admin, purge_user_admin,
    update_candidate_crm_meta, execute_bulk_candidate_action, invalidate_crm_cache,
    get_sessions_activity_log
)
from core.email_sender import send_recovery_offer_email, send_feedback_reply_email
from core.payment import apply_vip_latest_feed_lock, create_razorpay_order, verify_razorpay_signature
from core.security import BotShieldMiddleware, validate_uploaded_file, acquire_search_slot, release_search_slot
from core.sitemap_generator import (
    generate_sitemap_index, generate_main_sitemap,
    generate_categories_sitemap, generate_jobs_sitemap
)
from core.seo_renderer import render_category_page
from core.legal_renderer import (
    render_terms_page, render_privacy_page, render_privacy_choices_page,
    render_refund_page, render_contact_page
)

# In-Memory Cache for Composite Candidate Search Results
_API_SEARCH_CACHE = {}
_API_SEARCH_CACHE_LOCK = threading.Lock()
_API_SEARCH_CACHE_TTL = 7200  # 2 Hours

# High-Performance In-Memory Cache for Omni Search Discovery (Sub-millisecond responses under load)
_OMNI_SEARCH_CACHE = {}
_OMNI_SEARCH_CACHE_LOCK = threading.Lock()
_OMNI_SEARCH_CACHE_TTL = 300  # 5 Minutes
_OMNI_SEARCH_CACHE_MAX = 2000
_INDEX_HTML_CACHE = {"mtime": 0.0, "content": ""}
_INDEX_HTML_LOCK = threading.Lock()


def _get_cached_index_html(index_file: str) -> str:
    mtime = os.path.getmtime(index_file)
    with _INDEX_HTML_LOCK:
        if _INDEX_HTML_CACHE["content"] and _INDEX_HTML_CACHE["mtime"] == mtime:
            return _INDEX_HTML_CACHE["content"]
    with open(index_file, "r", encoding="utf-8") as f:
        html = f.read()
    with _INDEX_HTML_LOCK:
        _INDEX_HTML_CACHE["mtime"] = mtime
        _INDEX_HTML_CACHE["content"] = html
    return html

# Executive Admin Rate Limiting & Brute-Force Lockout Defense
_FAILED_ADMIN_ATTEMPTS = {}
_FAILED_ADMIN_LOCK = threading.Lock()
_MAX_FAILED_ADMIN_ATTEMPTS = 5
_LOCKOUT_WINDOW_SECONDS = 900  # 15 minutes

def _is_ip_locked_out_admin(ip: str) -> bool:
    now = time.time()
    with _FAILED_ADMIN_LOCK:
        attempts = _FAILED_ADMIN_ATTEMPTS.get(ip, [])
        valid_attempts = [t for t in attempts if now - t < _LOCKOUT_WINDOW_SECONDS]
        _FAILED_ADMIN_ATTEMPTS[ip] = valid_attempts
        return len(valid_attempts) >= _MAX_FAILED_ADMIN_ATTEMPTS

def _record_failed_admin_attempt(ip: str):
    now = time.time()
    with _FAILED_ADMIN_LOCK:
        if ip not in _FAILED_ADMIN_ATTEMPTS:
            _FAILED_ADMIN_ATTEMPTS[ip] = []
        _FAILED_ADMIN_ATTEMPTS[ip].append(now)

def _reset_failed_admin_attempts(ip: str):
    with _FAILED_ADMIN_LOCK:
        if ip in _FAILED_ADMIN_ATTEMPTS:
            del _FAILED_ADMIN_ATTEMPTS[ip]

app = FastAPI(title="Almond Jobs - Direct Corporate Career Engine", version="2.0.0")

@app.middleware("http")
async def add_anti_cache_headers(request: Request, call_next):
    response = await call_next(request)
    path = request.url.path
    if path == "/" or path.endswith((".html", ".js", ".css")):
        response.headers["Cache-Control"] = "no-cache, no-store, must-revalidate, max-age=0"
        response.headers["Pragma"] = "no-cache"
        response.headers["Expires"] = "0"
    return response



# Security Hardening: Bot Shield & Rate Limiting Middleware
app.add_middleware(BotShieldMiddleware)

# High-Performance Compression: GZip responses > 1KB (shrinks HTML/JS/JSON payloads by 75-85%)
app.add_middleware(GZipMiddleware, minimum_size=1000)

# Secure CORS Policy (Restricts open wildcards with credentials)
app.add_middleware(
    CORSMiddleware,
    allow_origin_regex=r"^https?://((www\.)?almondjobs\.com|almond[a-zA-Z0-9-]*\.onrender\.com|localhost|127\.0\.0\.1)(:\d+)?$",
    allow_credentials=True,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["*"],
    expose_headers=["Content-Disposition", "X-Almond-Shield"],
)

def _extract_uid_from_token(tok_res) -> str:
    """Normalize return value from verify_session_token (dict or string) to a user_id string."""
    if isinstance(tok_res, dict):
        return str(tok_res.get("user_id") or tok_res.get("id") or "").strip()
    return str(tok_res or "").strip()


def _get_client_ip(request: Request) -> str:
    """Extract real client IP safely behind Cloudflare / reverse proxies."""
    cf_ip = (request.headers.get("cf-connecting-ip") or "").strip()
    if cf_ip:
        return cf_ip
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        return forwarded.split(",")[0].strip()
    return request.client.host if request.client else "127.0.0.1"


def _resolve_request_client_and_user(request: Request) -> tuple:
    """Extract forwarded client IP, User-Agent, and authenticated session candidate identity."""
    client_ip = _get_client_ip(request)
    user_agent = request.headers.get("user-agent", "")
    vis_name = ""
    vis_email = ""
    sess_cookie = request.cookies.get("almond_session_token", "").strip()
    if sess_cookie:
        uid = _extract_uid_from_token(verify_session_token(sess_cookie))
        if uid:
            prof = get_user_profile(uid)
            if prof:
                vis_name = prof.get("full_name", "")
                vis_email = prof.get("email", "")
    return client_ip, user_agent, vis_name, vis_email


def _is_admin_browser_request(request: Request) -> bool:
    adm_sess = (request.cookies.get("almond_admin_session") or "").strip()
    if adm_sess and _verify_admin_session_cookie(adm_sess):
        return True
    leg_key = (request.cookies.get("almond_admin_key") or "").strip()
    if leg_key and _is_valid_admin_key(leg_key):
        return True
    return False


@app.middleware("http")
async def add_performance_cache_headers(request: Request, call_next):
    path = request.url.path

    # Track real-time visitor telemetry for candidate pageviews (excluding HEAD probes, admin & static assets)
    if (
        request.method != "HEAD"
        and not path.startswith("/static/")
        and not path.startswith("/admin")
        and not path.startswith("/api/admin")
        and path not in ["/favicon.ico", "/health", "/ping", "/robots.txt", "/sitemap.xml", "/llms.txt", "/manifest.json", "/manifest.webmanifest", "/sw.js"]
    ):
        try:
            client_ip, user_agent, vis_name, vis_email = _resolve_request_client_and_user(request)
            referrer = request.headers.get("referer", "")
            model_hint = request.headers.get("sec-ch-ua-model", "").strip('"')
            plat_hint = request.headers.get("sec-ch-ua-platform", "").strip('"')
            plat_ver = request.headers.get("sec-ch-ua-platform-version", "").strip('"')
            client_hints = {
                "model": model_hint,
                "platform": plat_hint,
                "platform_version": plat_ver
            }
            # Extract proxy/Cloudflare geo headers if available
            cf_city = request.headers.get("cf-ipcity", "").strip()
            cf_region = request.headers.get("cf-region", "").strip()
            cf_country = request.headers.get("cf-ipcountry", "").strip()
            loc_parts = [p for p in [cf_city, cf_region, cf_country] if p and p.upper() != "XX"]
            proxy_location = ", ".join(loc_parts)

            anon_id = (request.cookies.get("almond_anon_id") or "").strip()
            is_adm_flag = 1 if _is_admin_browser_request(request) else 0
            is_test_flag = 1 if (vis_email and is_dummy_email(vis_email)) else 0

            q = request.query_params
            record_page_visit(
                path, client_ip, user_agent, referrer,
                client_hints=client_hints,
                location=proxy_location,
                user_name=vis_name,
                user_email=vis_email,
                utm_source=q.get("utm_source", ""),
                utm_medium=q.get("utm_medium", ""),
                utm_campaign=q.get("utm_campaign", ""),
                utm_content=q.get("utm_content", ""),
                fbclid=q.get("fbclid", ""),
                anon_id=anon_id,
                utm_adset=q.get("utm_adset", ""),
                is_admin=is_adm_flag,
                is_test=is_test_flag
            )
        except Exception:
            pass

    response = await call_next(request)
    # Static assets: cache versioned (?v=...) bundles safely, allow bfcache on HTML (no no-store)
    if path.startswith("/static/"):
        if path.endswith(".js") or path.endswith(".css"):
            if "v=" in (request.url.query or ""):
                response.headers["Cache-Control"] = "public, max-age=604800"
            else:
                response.headers["Cache-Control"] = "no-cache, must-revalidate"
        else:
            response.headers["Cache-Control"] = "public, max-age=86400"
    elif path == "/" or path.startswith("/jobs/"):
        response.headers["Cache-Control"] = "no-cache, must-revalidate"
    return response

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
UPLOAD_DIR = os.path.join(BASE_DIR, "uploads")
STATIC_DIR = os.path.join(BASE_DIR, "static")
TEMPLATES_DIR = os.path.join(BASE_DIR, "templates")

os.makedirs(UPLOAD_DIR, exist_ok=True)
os.makedirs(STATIC_DIR, exist_ok=True)
os.makedirs(TEMPLATES_DIR, exist_ok=True)

app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")

@app.on_event("startup")
async def on_startup():
    start_curated_feed_scheduler()

@app.get("/manifest.json", include_in_schema=False)
@app.get("/manifest.webmanifest", include_in_schema=False)
async def serve_manifest():
    manifest_path = os.path.join(STATIC_DIR, "manifest.json")
    return FileResponse(manifest_path, media_type="application/manifest+json")

@app.get("/sw.js", include_in_schema=False)
async def serve_service_worker():
    sw_path = os.path.join(STATIC_DIR, "sw.js")
    return FileResponse(
        sw_path,
        media_type="application/javascript",
        headers={"Service-Worker-Allowed": "/", "Cache-Control": "no-cache"}
    )

@app.get("/favicon.ico", include_in_schema=False)
async def favicon():
    fav_path = os.path.join(STATIC_DIR, "favicon.ico")
    if os.path.exists(fav_path):
        return FileResponse(fav_path, media_type="image/x-icon")
    return FileResponse(os.path.join(STATIC_DIR, "logo.png"), media_type="image/png")

@app.get("/robots.txt", include_in_schema=False)
async def serve_robots():
    robots_path = os.path.join(STATIC_DIR, "robots.txt")
    if os.path.exists(robots_path):
        return FileResponse(robots_path, media_type="text/plain; charset=utf-8")
    return Response(content="User-agent: *\nAllow: /\n", media_type="text/plain")

@app.get("/llms.txt", include_in_schema=False)
async def serve_llms():
    llms_path = os.path.join(STATIC_DIR, "llms.txt")
    if os.path.exists(llms_path):
        return FileResponse(llms_path, media_type="text/plain; charset=utf-8")
    return Response(content="# Almond Jobs\nhttps://almondjobs.com\n", media_type="text/plain")

@app.get("/llms-full.txt", include_in_schema=False)
async def serve_llms_full():
    llms_path = os.path.join(STATIC_DIR, "llms-full.txt")
    if os.path.exists(llms_path):
        return FileResponse(llms_path, media_type="text/plain; charset=utf-8")
    return Response(content="# Almond Jobs Full Spec\nhttps://almondjobs.com\n", media_type="text/plain")

INDEXNOW_KEY = "b7e4f8812c854e4c92da1578f56efb89"

@app.get(f"/{INDEXNOW_KEY}.txt", include_in_schema=False)
async def serve_indexnow_key():
    return PlainTextResponse(INDEXNOW_KEY)

@app.get("/indexnow-key.txt", include_in_schema=False)
async def serve_indexnow_alias():
    return PlainTextResponse(INDEXNOW_KEY)

@app.get("/BingSiteAuth.xml", include_in_schema=False)
async def serve_bing_site_auth():
    auth_path = os.path.join(STATIC_DIR, "BingSiteAuth.xml")
    if os.path.exists(auth_path):
        return FileResponse(auth_path, media_type="application/xml")
    return Response(status_code=404)

@app.get("/google432aa8a1b134fe0c.html", include_in_schema=False)
async def serve_google_site_verification():
    g_path = os.path.join(STATIC_DIR, "google432aa8a1b134fe0c.html")
    if os.path.exists(g_path):
        return FileResponse(g_path, media_type="text/html")
    return Response(status_code=404)

@app.get("/sitemap.xml", include_in_schema=False)
async def sitemap_index():
    return Response(content=generate_sitemap_index(), media_type="application/xml")

@app.get("/sitemap-main.xml", include_in_schema=False)
async def sitemap_main():
    return Response(content=generate_main_sitemap(), media_type="application/xml")

@app.get("/sitemap-categories.xml", include_in_schema=False)
async def sitemap_categories():
    return Response(content=generate_categories_sitemap(), media_type="application/xml")

@app.get("/sitemap-jobs.xml", include_in_schema=False)
async def sitemap_jobs():
    return Response(content=generate_jobs_sitemap(), media_type="application/xml")

@app.get("/it-jobs", response_class=HTMLResponse)
async def serve_it_jobs():
    return HTMLResponse(content=render_category_page("it-jobs"))

@app.get("/non-it-jobs", response_class=HTMLResponse)
async def serve_non_it_jobs():
    return HTMLResponse(content=render_category_page("non-it-jobs"))

@app.get("/core-jobs", response_class=HTMLResponse)
async def serve_core_jobs():
    return HTMLResponse(content=render_category_page("core-jobs"))

@app.get("/free-jobs", response_class=HTMLResponse)
async def serve_free_jobs():
    return HTMLResponse(content=render_category_page("free-jobs"))

@app.get("/high-paying-jobs", response_class=HTMLResponse)
async def serve_high_paying_jobs():
    return HTMLResponse(content=render_category_page("high-paying-jobs"))

@app.get("/no-mediator-jobs", response_class=HTMLResponse)
@app.get("/no-consultancy-jobs", response_class=HTMLResponse)
async def serve_no_mediator_jobs():
    return HTMLResponse(content=render_category_page("no-mediator-jobs"))

@app.get("/naukri-alternative", response_class=HTMLResponse)
async def serve_naukri_alt():
    return HTMLResponse(content=render_category_page("naukri-alternative"))

@app.get("/smartrecruiters-direct", response_class=HTMLResponse)
async def serve_smartrecruiters_direct():
    return HTMLResponse(content=render_category_page("smartrecruiters-direct-jobs"))

@app.get("/almond-jobs", response_class=HTMLResponse)
@app.get("/jobs/almond-jobs", response_class=HTMLResponse)
async def serve_almond_jobs_direct():
    return HTMLResponse(content=render_category_page("almond-jobs"))

@app.get("/almond-job", response_class=HTMLResponse)
@app.get("/jobs/almond-job", response_class=HTMLResponse)
async def serve_almond_job_direct():
    return HTMLResponse(content=render_category_page("almond-job"))

@app.api_route("/jobs", methods=["GET", "HEAD"], response_class=HTMLResponse)
async def serve_jobs_workspace(request: Request):
    return await _render_app_page(request, is_jobs_page=True)

@app.get("/jobs/{slug}", response_class=HTMLResponse)
async def serve_category_jobs(slug: str):
    return HTMLResponse(content=render_category_page(slug))

@app.get("/feed/{feed_type}", response_class=HTMLResponse)
async def serve_feed_page(feed_type: str):
    slug_map = {
        "internships": "direct-internships-2026",
        "aiml": "ai-ml-specialist",
        "entrylevel": "entry-level-swe"
    }
    target_slug = slug_map.get(feed_type, "software-engineer")
    return HTMLResponse(content=render_category_page(target_slug))

@app.get("/terms", response_class=HTMLResponse)
@app.get("/terms-and-conditions", response_class=HTMLResponse)
async def serve_terms():
    return HTMLResponse(content=render_terms_page())

@app.get("/privacy", response_class=HTMLResponse)
@app.get("/privacy-policy", response_class=HTMLResponse)
async def serve_privacy():
    return HTMLResponse(content=render_privacy_page())

@app.get("/privacy-choices", response_class=HTMLResponse)
@app.get("/your-privacy-choices", response_class=HTMLResponse)
async def serve_privacy_choices():
    return HTMLResponse(content=render_privacy_choices_page())

@app.get("/refund-policy", response_class=HTMLResponse)
@app.get("/refunds", response_class=HTMLResponse)
@app.get("/refund", response_class=HTMLResponse)
async def serve_refund_policy():
    return HTMLResponse(content=render_refund_page())

@app.get("/contact", response_class=HTMLResponse)
@app.get("/contact-us", response_class=HTMLResponse)
async def serve_contact():
    return HTMLResponse(content=render_contact_page())

@app.api_route("/health", methods=["GET", "HEAD"])
@app.api_route("/ping", methods=["GET", "HEAD"])
async def health_check():
    return JSONResponse(
        status_code=200,
        content={
            "status": "healthy",
            "service": "almondjobs",
            "uptime": "100%",
            "live_feeds": "3.3M+",
            "timestamp": int(time.time())
        }
    )

EUROZONE_COUNTRIES = {
    "NL", "DE", "FR", "IT", "ES", "PT", "BE", "AT", "IE", "FI",
    "GR", "SK", "EE", "LV", "LT", "SI", "LU", "MT", "CY", "HR"
}

def resolve_currency_for_country(country_code: str) -> tuple[str, str]:
    cc = (country_code or "").strip().upper()
    if cc == "IN":
        return cc, "INR"
    elif cc in ("GB", "UK"):
        return cc, "GBP"
    elif cc in EUROZONE_COUNTRIES:
        return cc, "EUR"
    elif cc:
        return cc, "USD"
    return "UNKNOWN", "INR"

@app.get("/api/geo-currency")
async def get_geo_currency(request: Request):
    """
    Real-time network IP geolocation currency resolution.
    Reads Cloudflare CF-IPCountry header, X-Country-Code, or GeoIP indicators
    to provide instant zero-permission currency matching for VPNs and global candidates.
    """
    cf_country = (
        request.headers.get("cf-ipcountry")
        or request.headers.get("x-country-code")
        or request.headers.get("x-geo-country")
        or ""
    ).strip().upper()
    
    country, currency = resolve_currency_for_country(cf_country)
    return {
        "status": "success",
        "country": country,
        "currency": currency,
        "source": "cf-ipcountry" if cf_country else "fallback"
    }

@app.api_route("/", methods=["GET", "HEAD"], response_class=HTMLResponse)
async def serve_index(request: Request):
    return await _render_app_page(request, is_jobs_page=False)

async def _render_app_page(request: Request, is_jobs_page: bool = False):
    index_file = os.path.join(TEMPLATES_DIR, "index.html")
    if os.path.exists(index_file):
        content = _get_cached_index_html(index_file)
        if Config.GA_MEASUREMENT_ID:
            content = content.replace('window.__ALMOND_GA_ID__ || ""', f'"{Config.GA_MEASUREMENT_ID}"')
        pixel_id = get_meta_pixel_id()
        if pixel_id:
            content = content.replace('window.__ALMOND_META_PIXEL_ID__ || ""', f'"{pixel_id}"')

        # Resolve real IP geolocation from Cloudflare CF-IPCountry header
        cf_country = (
            request.headers.get("cf-ipcountry")
            or request.headers.get("x-country-code")
            or request.headers.get("x-geo-country")
            or ""
        ).strip().upper()
        country, currency = resolve_currency_for_country(cf_country)
        if country != "UNKNOWN":
            meta_tags = f'<meta name="server-geo-country" content="{country}">\n    <meta name="server-geo-currency" content="{currency}">'
            content = content.replace("<head>", f"<head>\n    {meta_tags}", 1)

        # Inline initial geo-matched omni feed on GET / and unfiltered GET /jobs for 0ms first paint
        has_jobs_filters = is_jobs_page and any(
            (request.query_params.get(k) or "").strip()
            for k in ("q", "loc", "filter", "exp", "pkg", "mode", "resume")
        )
        if request.method == "GET" and not has_jobs_filters:
            try:
                sess_cookie = request.cookies.get("almond_session_token", "").strip()
                user_data = verify_session_token(sess_cookie) if sess_cookie else None
                u_logged_in = bool(user_data)
                uid = (user_data.get("id") or user_data.get("user_id") or "") if user_data else ""
                u_paid = is_user_paid(uid) if (u_logged_in and uid) else False
                eff_country = _CF_COUNTRY_NAMES.get(cf_country, "") or (country if country not in ("UNKNOWN", "GLOBAL") else "")
                boot_res = await asyncio.to_thread(
                    _get_or_compute_omni_feed,
                    q="",
                    location="all",
                    category="All",
                    effective_min_lpa=0.0,
                    work_mode="all",
                    contract_type="all",
                    skills_list=None,
                    match_resume=False,
                    target_role=None,
                    max_days=0,
                    sort_by="best_match",
                    limit=15,
                    offset=0,
                    refresh=False,
                    user_paid=u_paid,
                    user_logged_in=u_logged_in,
                    effective_country=eff_country,
                    feed_nonce="boot"
                )
                boot_payload = json.dumps({
                    "country": eff_country,
                    "logged_in": u_logged_in,
                    "paid": u_paid,
                    "result": boot_res
                }).replace("</", "<\\/")
                if not is_jobs_page:
                    latest_showcase_boot = await asyncio.to_thread(
                        get_latest_showcase_feed,
                        limit=24,
                        offset=0,
                        user_is_paid=u_paid,
                        user_is_logged_in=u_logged_in
                    )
                    latest_payload = json.dumps(latest_showcase_boot).replace("</", "<\\/")
                    boot_script = (
                        f"<script>window.__ALMOND_INITIAL_FEED__ = {boot_payload};"
                        f"window.__ALMOND_LATEST_SHOWCASE__ = {latest_payload};</script>"
                    )
                else:
                    boot_script = f"<script>window.__ALMOND_INITIAL_FEED__ = {boot_payload};</script>"
                content = content.replace("</body>", f"    {boot_script}\n</body>", 1)
            except Exception as boot_err:
                print(f"[BOOT_FEED] Inline preload note: {boot_err}")
        ctrl = get_platform_controls()
        public_ctrl = {
            "banner_enabled": bool(ctrl.get("banner_enabled")),
            "banner_text": ctrl.get("banner_text", ""),
            "banner_type": ctrl.get("banner_type", "promo"),
            "banner_cta_text": ctrl.get("banner_cta_text", ""),
            "banner_cta_url": ctrl.get("banner_cta_url", ""),
            "maintenance_mode": bool(ctrl.get("maintenance_mode")),
            "upsell_mode": ctrl.get("upsell_mode", "standard"),
            "ai_pitch_enabled": bool(ctrl.get("ai_pitch_enabled", True)),
            "cover_letter_enabled": bool(ctrl.get("cover_letter_enabled", True)),
            "pro_paywall_enabled": bool(ctrl.get("pro_paywall_enabled", True)),
            "export_pro_only": bool(ctrl.get("export_pro_only", True)),
            "show_linkedin_jobs": bool(ctrl.get("show_linkedin_jobs", True)),
            "trending_roles": ctrl.get("trending_roles") or [],
        }
        ctrl_json = json.dumps(public_ctrl).replace("</", "<\\/")
        jobs_flag_js = "window.__ALMOND_JOBS_PAGE__ = true;" if is_jobs_page else "window.__ALMOND_JOBS_PAGE__ = false;"
        content = content.replace("</body>", f"    <script>{jobs_flag_js} window.__ALMOND_CONTROLS__ = {ctrl_json};</script>\n</body>", 1)
        if is_jobs_page:
            content = content.replace('<body class="', '<body class="almond-jobs-workspace ', 1)
            content = content.replace("<title>", "<title>Jobs Search & Resume Match | ", 1)
        return HTMLResponse(content=content)
    return HTMLResponse("<h1>Almond Jobs Platform is starting up...</h1>")

@app.get("/start", response_class=HTMLResponse)
async def serve_start_quiz(request: Request):
    quiz_file = os.path.join(TEMPLATES_DIR, "start_quiz.html")
    if os.path.exists(quiz_file):
        with open(quiz_file, "r", encoding="utf-8") as f:
            content = f.read()
        pixel_id = get_meta_pixel_id()
        if pixel_id:
            content = content.replace('window.__ALMOND_META_PIXEL_ID__ || ""', f'"{pixel_id}"')
        return HTMLResponse(content=content)
    return RedirectResponse(url="/")

@app.get("/template/{template_id}", response_class=HTMLResponse)
async def serve_template(template_id: int):
    template_map = {
        1: "template_1_executive_terminal.html",
        2: "template_2_split_studio.html",
        3: "template_3_bento_grid.html",
        4: "template_4_stepper_funnel.html",
        5: "template_5_neural_matrix.html"
    }
    filename = template_map.get(template_id)
    if not filename:
        raise HTTPException(status_code=404, detail="Template not found. Please choose 1 to 5.")
    filepath = os.path.join(TEMPLATES_DIR, filename)
    if os.path.exists(filepath):
        with open(filepath, "r", encoding="utf-8") as f:
            return f.read()
    raise HTTPException(status_code=404, detail=f"Template file {filename} not found.")

@app.get("/kage-preview", response_class=HTMLResponse)
async def serve_kage_preview():
    filepath = os.path.join(TEMPLATES_DIR, "kage_preview.html")
    if os.path.exists(filepath):
        with open(filepath, "r", encoding="utf-8") as f:
            return f.read()
    raise HTTPException(status_code=404, detail="kage_preview.html not found.")

# ============================================================================
# Executive Telemetry, Traffic Analytics & Candidate Directory Endpoints
# ============================================================================

def _is_valid_admin_key(key: str) -> bool:
    """Constant-time verification of admin secret key, rejecting insecure defaults in production."""
    if not key or not Config.ADMIN_SECRET_KEY:
        return False
    if Config.IS_PRODUCTION and Config.ADMIN_SECRET_KEY.strip() == "almond2026":
        return False
    return hmac.compare_digest(key.strip(), Config.ADMIN_SECRET_KEY.strip())


def _create_admin_session_cookie() -> str:
    iat = str(int(time.time()))
    nonce = uuid.uuid4().hex[:16]
    payload = f"adm.{iat}.{nonce}"
    sig = hmac.new(Config.ADMIN_SECRET_KEY.encode("utf-8"), payload.encode("utf-8"), hashlib.sha256).hexdigest()
    return f"{payload}.{sig}"


def _verify_admin_session_cookie(val: str) -> Optional[str]:
    if not val or not val.startswith("adm."):
        return None
    if Config.IS_PRODUCTION and Config.ADMIN_SECRET_KEY.strip() == "almond2026":
        return None
    parts = val.split(".")
    if len(parts) != 4:
        return None
    _, iat_str, nonce, sig = parts
    try:
        iat = int(iat_str)
    except ValueError:
        return None
    if time.time() - iat > 12 * 3600:
        return None
    payload = f"adm.{iat_str}.{nonce}"
    expected = hmac.new(Config.ADMIN_SECRET_KEY.encode("utf-8"), payload.encode("utf-8"), hashlib.sha256).hexdigest()
    if not hmac.compare_digest(sig, expected):
        return None
    return val


def _compute_admin_csrf(session_val: str) -> str:
    if not session_val or not Config.ADMIN_SECRET_KEY:
        return ""
    return hmac.new(Config.ADMIN_SECRET_KEY.encode("utf-8"), f"csrf:{session_val}".encode("utf-8"), hashlib.sha256).hexdigest()[:32]


def _require_admin_api(
    request: Request,
    payload: Optional[dict] = None,
    key_param: Optional[str] = None,
    require_csrf: bool = False,
) -> str:
    """Enforce Admin API auth via signed HttpOnly session (+ CSRF on mutations) or X-Admin-Key header."""
    client_ip = _get_client_ip(request)
    if _is_ip_locked_out_admin(client_ip):
        raise HTTPException(status_code=429, detail="Too many failed administrative attempts. Please wait 15 minutes.")

    header_key = (request.headers.get("x-admin-key") or "").strip()
    if header_key:
        if _is_valid_admin_key(header_key):
            _reset_failed_admin_attempts(client_ip)
            return client_ip
        _record_failed_admin_attempt(client_ip)
        raise HTTPException(status_code=401, detail="Unauthorized: Invalid admin secret key.")

    adm_sess = _verify_admin_session_cookie((request.cookies.get("almond_admin_session") or "").strip())
    if adm_sess:
        if require_csrf:
            csrf_hdr = (request.headers.get("x-csrf-token") or "").strip()
            expected_csrf = _compute_admin_csrf(adm_sess)
            if not csrf_hdr or not hmac.compare_digest(csrf_hdr, expected_csrf):
                raise HTTPException(status_code=403, detail="CSRF verification failed. Refresh admin dashboard.")
        return client_ip

    # Development / automated regression test compatibility fallback (never enabled in production)
    if not Config.IS_PRODUCTION:
        legacy_cookie = (request.cookies.get("almond_admin_key") or "").strip()
        body_key = (payload.get("key") if isinstance(payload, dict) else "") or ""
        provided = (key_param or body_key or legacy_cookie or "").strip()
        if provided and _is_valid_admin_key(provided):
            return client_ip

    raise HTTPException(status_code=401, detail="Unauthorized admin session.")


def _set_admin_cookies(response: Response, sess_val: str, request: Request):
    is_https = (request.url.scheme == "https") or (request.headers.get("x-forwarded-proto", "") == "https")
    response.set_cookie(
        key="almond_admin_session",
        value=sess_val,
        max_age=12 * 3600,
        httponly=True,
        samesite="lax",
        secure=is_https,
    )


@app.post("/admin/login")
async def admin_login_post(request: Request):
    """Authenticate admin via POST body (never URL query params) and issue signed HttpOnly session cookie."""
    client_ip = _get_client_ip(request)
    if _is_ip_locked_out_admin(client_ip):
        raise HTTPException(status_code=429, detail="Too many failed administrative login attempts. Wait 15 minutes.")

    raw_body = await request.body()
    ctype = (request.headers.get("content-type") or "").lower()
    key = ""
    if "application/json" in ctype:
        try:
            key = str(json.loads(raw_body.decode("utf-8")).get("key") or "").strip()
        except Exception:
            key = ""
    else:
        from urllib.parse import parse_qs
        form = parse_qs(raw_body.decode("utf-8", errors="ignore"))
        key = str((form.get("key") or [""])[0] or "").strip()

    if not _is_valid_admin_key(key):
        _record_failed_admin_attempt(client_ip)
        if "application/json" in ctype:
            raise HTTPException(status_code=401, detail="Invalid administrative key.")
        env = Environment(loader=FileSystemLoader(TEMPLATES_DIR), autoescape=select_autoescape(['html', 'xml']))
        tpl = env.get_template("admin.html")
        prod_warn = Config.IS_PRODUCTION and Config.ADMIN_SECRET_KEY.strip() == "almond2026"
        return HTMLResponse(
            content=tpl.render(is_authenticated=False, csrf_token="", auth_error=True, prod_key_error=prod_warn, analytics={}, overview={}, candidates=[], pricing_tiers=[], meta_pixel_id=""),
            status_code=401,
        )

    _reset_failed_admin_attempts(client_ip)
    sess_val = _create_admin_session_cookie()
    log_admin_audit("admin_login", "admin_portal", "Authenticated via POST /admin/login", actor_ip=client_ip)
    if "application/json" in ctype:
        resp = JSONResponse(content={"status": "success", "csrf_token": _compute_admin_csrf(sess_val)})
    else:
        resp = RedirectResponse(url="/admin", status_code=303)
    _set_admin_cookies(resp, sess_val, request)
    return resp


@app.post("/admin/logout")
async def admin_logout_post(request: Request):
    client_ip = _get_client_ip(request)
    log_admin_audit("admin_logout", "admin_portal", "Signed out", actor_ip=client_ip)
    resp = RedirectResponse(url="/admin", status_code=303)
    resp.delete_cookie("almond_admin_session")
    resp.delete_cookie("almond_admin_key")
    return resp


@app.get("/admin", response_class=HTMLResponse)
async def serve_admin_dashboard(
    request: Request,
    key: Optional[str] = Query(None),
    logout: Optional[int] = Query(None)
):
    """Almond Jobs Unified Admin CRM & Control Center."""
    if logout == 1:
        res = RedirectResponse(url="/admin", status_code=303)
        res.delete_cookie("almond_admin_session")
        res.delete_cookie("almond_admin_key")
        return res

    client_ip = _get_client_ip(request)
    if _is_ip_locked_out_admin(client_ip):
        raise HTTPException(status_code=429, detail="Too many failed administrative login attempts. Please wait 15 minutes before retrying.")

    adm_sess = _verify_admin_session_cookie((request.cookies.get("almond_admin_session") or "").strip())
    auth_error = False
    new_sess_to_set = None

    if not adm_sess:
        # In non-production dev/automated verification only, accept legacy cookie or ?key= query and upgrade to signed HttpOnly session
        if not Config.IS_PRODUCTION:
            legacy_val = (key or request.cookies.get("almond_admin_key") or "").strip()
            if legacy_val:
                if _is_valid_admin_key(legacy_val):
                    _reset_failed_admin_attempts(client_ip)
                    new_sess_to_set = _create_admin_session_cookie()
                    adm_sess = new_sess_to_set
                else:
                    _record_failed_admin_attempt(client_ip)
                    auth_error = True
        elif key:
            auth_error = True

    env = Environment(loader=FileSystemLoader(TEMPLATES_DIR), autoescape=select_autoescape(['html', 'xml']))
    template = env.get_template("admin.html")

    if adm_sess:
        csrf_token = _compute_admin_csrf(adm_sess)
        overview = get_crm_overview(window_days=30)
        analytics = get_analytics_summary()
        candidates = get_all_users_admin()
        genuine_count = sum(1 for c in candidates if not c.get("is_dummy"))
        dummy_count = sum(1 for c in candidates if c.get("is_dummy"))
        new_count = sum(1 for c in candidates if not c.get("is_dummy") and c.get("is_new"))
        vip_count = sum(1 for c in candidates if not c.get("is_dummy") and c.get("is_paid"))
        journeys_data = get_live_session_journeys(limit=50)
        rendered = template.render(
            is_authenticated=True,
            csrf_token=csrf_token,
            auth_error=False,
            prod_key_error=False,
            overview=overview,
            analytics=analytics,
            candidates=candidates,
            genuine_count=genuine_count,
            dummy_count=dummy_count,
            new_count=new_count,
            vip_count=vip_count,
            pricing_tiers=get_dynamic_pricing(include_inactive=True),
            contributions=get_recent_contributions(limit=50),
            feedback_items=get_all_candidate_feedback(),
            revenue_analytics=get_crm_revenue_summary(),
            meta_pixel_id=get_meta_pixel_id(),
            smtp_configured=Config.is_smtp_configured(),
            controls=get_platform_controls(),
            feeds_health=get_feeds_health_report(),
            linkedin_status=get_linkedin_breaker_status(),
            audit_logs=get_audit_log(limit=60).get("items", []),
            sessions_log=get_sessions_activity_log(limit=60),
            visitor_journeys=journeys_data.get("sessions", []),
            journeys_stats=journeys_data.get("stats", {}),
        )
        response = HTMLResponse(content=rendered)
        if new_sess_to_set:
            _set_admin_cookies(response, new_sess_to_set, request)
        return response
    else:
        prod_warn = Config.IS_PRODUCTION and Config.ADMIN_SECRET_KEY.strip() == "almond2026"
        rendered = template.render(
            is_authenticated=False,
            csrf_token="",
            auth_error=auth_error,
            prod_key_error=prod_warn,
            overview={},
            analytics={},
            candidates=[],
            pricing_tiers=[],
            meta_pixel_id="",
            controls={},
            feeds_health={},
            linkedin_status={},
            audit_logs=[],
            sessions_log={"sessions": [], "stats": {}},
            smtp_configured=False,
        )
        return HTMLResponse(content=rendered)


@app.post("/api/admin/clean-test-candidates")
async def clean_test_candidates_endpoint(request: Request, key: Optional[str] = Query(None)):
    """Safely purge synthetic test accounts from the database so only real candidate signups remain."""
    client_ip = _require_admin_api(request, key_param=key, require_csrf=True)
    res = purge_dummy_candidates_admin()
    invalidate_crm_cache()
    log_admin_audit("clean_test_candidates", "users", json.dumps(res)[:300], actor_ip=client_ip)
    return res


@app.get("/api/admin/metrics")
async def get_admin_metrics(request: Request, key: Optional[str] = Query(None)):
    """API endpoint for live polling of analytics telemetry and candidate directory."""
    _require_admin_api(request, key_param=key)
    return {
        "status": "success",
        "analytics": get_analytics_summary(),
        "candidates": get_all_users_admin()
    }


@app.post("/api/telemetry/event")
async def api_record_telemetry_event(request: Request, payload: dict = Body(...)):
    """Record client-side candidate conversion funnel milestones with preserved UTM attribution."""
    event_name = str(payload.get("event_name", "") or "").strip().lower()
    if not event_name:
        raise HTTPException(status_code=400, detail="Missing event_name.")
    client_ip, user_agent, vis_name, vis_email = _resolve_request_client_and_user(request)
    anon_id = (request.cookies.get("almond_anon_id") or payload.get("anon_id") or "").strip()
    is_adm_flag = 1 if _is_admin_browser_request(request) else 0
    final_email = str(payload.get("user_email", "") or "") or vis_email
    is_test_flag = 1 if (final_email and is_dummy_email(final_email)) else 0

    meta_dict = payload.get("meta") if isinstance(payload.get("meta"), dict) else {}
    for extra_key in ["dwell_time_seconds", "scroll_depth_percent", "exit_page", "last_action", "total_interactions", "city_hint", "exit_reason", "chip", "company", "role", "query", "stage", "trigger", "location", "exp", "min_lpa", "work_mode", "result_count", "feature", "step_name", "answer", "consent_status", "job_interest", "language"]:
        if extra_key in payload and extra_key not in meta_dict:
            meta_dict[extra_key] = payload[extra_key]
    consent_cookie = (request.cookies.get("almond_cookie_consent") or "").strip().lower()
    if consent_cookie and "consent_status" not in meta_dict:
        meta_dict["consent_status"] = consent_cookie
    recorded = record_funnel_event(
        event_name=event_name,
        client_ip=client_ip,
        user_agent=user_agent,
        utm_source=str(payload.get("utm_source", "") or ""),
        utm_medium=str(payload.get("utm_medium", "") or ""),
        utm_campaign=str(payload.get("utm_campaign", "") or ""),
        utm_content=str(payload.get("utm_content", "") or ""),
        fbclid=str(payload.get("fbclid", "") or ""),
        user_name=str(payload.get("user_name", "") or "") or vis_name,
        user_email=final_email,
        amount_inr=payload.get("amount_inr", 0) or 0,
        meta=meta_dict,
        anon_id=anon_id,
        utm_adset=str(payload.get("utm_adset", "") or ""),
        event_props=meta_dict,
        is_admin=is_adm_flag,
        is_test=is_test_flag,
    )
    return {"status": "success" if recorded else "ignored", "event_name": event_name}


@app.post("/api/telemetry/consent-context")
async def api_telemetry_consent_context(request: Request, payload: dict = Body(...)):
    """Store visitor privacy preference state and extract permitted non-PII location & job-interest context."""
    consent_status = str(payload.get("consent_status", "default_enabled") or "default_enabled").strip().lower()
    if consent_status not in ("default_enabled", "accepted", "essential", "declined", "opted_out"):
        raise HTTPException(status_code=400, detail="Invalid consent_status.")

    analytics_enabled = payload.get("analytics_enabled")
    advertising_enabled = payload.get("advertising_enabled")
    is_active = consent_status in ("default_enabled", "accepted")
    if analytics_enabled is False and advertising_enabled is False:
        is_active = False
        if consent_status == "accepted":
            consent_status = "opted_out"

    client_ip, user_agent, vis_name, vis_email = _resolve_request_client_and_user(request)
    anon_id = (request.cookies.get("almond_anon_id") or payload.get("anon_id") or "").strip()
    is_adm_flag = 1 if _is_admin_browser_request(request) else 0
    final_email = str(payload.get("user_email", "") or "").strip() or vis_email
    final_name = str(payload.get("user_name", "") or "").strip() or vis_name
    is_test_flag = 1 if (final_email and is_dummy_email(final_email)) else 0

    cf_city = request.headers.get("cf-ipcity", "").strip()
    cf_region = request.headers.get("cf-region", "").strip()
    cf_country = (
        request.headers.get("cf-ipcountry")
        or request.headers.get("x-country-code")
        or request.headers.get("x-geo-country")
        or ""
    ).strip().upper()
    timezone_hint = str(payload.get("timezone", "") or payload.get("city_hint", "") or "").strip()[:80]
    language = str(payload.get("language", "") or "").strip()[:32]
    screen = str(payload.get("screen", "") or "").strip()[:32]
    job_interest = payload.get("job_interest") if isinstance(payload.get("job_interest"), dict) else {}

    resolved_label = ""
    currency = "INR"
    country_out = ""
    if is_active:
        proxy_parts = [p for p in [cf_city, cf_region, cf_country] if p and p.upper() not in ("XX", "UNKNOWN")]
        if proxy_parts:
            resolved_label = ", ".join(proxy_parts)
        else:
            ip_geo = await asyncio.to_thread(lookup_ip_geo_sync, client_ip, 2.0)
            if ip_geo:
                resolved_label = ip_geo
        if not resolved_label and timezone_hint:
            from core.crm_analytics import _normalize_city_country
            c_h, co_h, _ = _normalize_city_country("", timezone_hint)
            if c_h:
                resolved_label = f"{c_h}, {co_h}" if co_h and co_h != c_h else c_h
        if cf_country:
            country_out, currency = resolve_currency_for_country(cf_country)
        elif "India" in resolved_label or ", IN" in resolved_label or "Asia/Kolkata" in timezone_hint or "Asia/Calcutta" in timezone_hint:
            country_out, currency = "IN", "INR"
        elif ", US" in resolved_label or "America/" in timezone_hint:
            country_out, currency = "US", "USD"
        elif ", GB" in resolved_label or "Europe/London" in timezone_hint:
            country_out, currency = "GB", "GBP"

    ev_name = {
        "default_enabled": "cookie_consent_default",
        "accepted": "cookie_consent_accept",
        "essential": "cookie_consent_essential",
        "declined": "cookie_consent_decline",
        "opted_out": "cookie_consent_decline",
    }[consent_status]

    meta_payload = {
        "consent_status": consent_status,
        "analytics_enabled": bool(True if analytics_enabled is None else analytics_enabled) if is_active else False,
        "advertising_enabled": bool(True if advertising_enabled is None else advertising_enabled) if is_active else False,
        "gpc_signal": bool(payload.get("gpc_signal")),
        "timezone": timezone_hint,
        "city_hint": timezone_hint,
        "language": language,
        "screen": screen,
        "resolved_location": resolved_label,
        "job_interest": job_interest if is_active else {},
        "has_self_reported_name": bool(final_name),
    }

    if anon_id or is_active:
        visitor_hash, _, _ = _compute_visitor_hash(client_ip, user_agent)
        if not is_test_flag:
            backfill_visitor_consent_context(
                visitor_hash=visitor_hash,
                anon_id=anon_id,
                location=resolved_label,
                user_name=final_name,
                user_email=final_email,
            )

    record_funnel_event(
        event_name=ev_name,
        client_ip=client_ip,
        user_agent=user_agent,
        utm_source=str(payload.get("utm_source", "") or ""),
        utm_medium=str(payload.get("utm_medium", "") or ""),
        utm_campaign=str(payload.get("utm_campaign", "") or ""),
        utm_content=str(payload.get("utm_content", "") or ""),
        fbclid=str(payload.get("fbclid", "") or ""),
        user_name=final_name,
        user_email=final_email,
        meta=meta_payload,
        anon_id=anon_id,
        utm_adset=str(payload.get("utm_adset", "") or ""),
        event_props=meta_payload,
        is_admin=is_adm_flag,
        is_test=is_test_flag,
    )

    resp = JSONResponse(
        content={
            "status": "success",
            "consent_status": consent_status,
            "geo": {
                "city": cf_city,
                "region": cf_region,
                "country": country_out or cf_country,
                "label": resolved_label,
                "timezone": timezone_hint,
                "currency": currency,
            },
            "job_interest": job_interest if is_active else {},
            "has_name": bool(final_name),
            "name_note": "Browser cookies cannot read external accounts or personal names; first name is only populated when voluntarily submitted by the visitor.",
        }
    )
    resp.set_cookie(
        key="almond_cookie_consent",
        value=consent_status,
        max_age=180 * 86400,
        path="/",
        samesite="lax",
        secure=Config.IS_PRODUCTION,
        httponly=False,
    )
    if is_active:
        if resolved_label:
            resp.set_cookie(
                key="almond_geo_location",
                value=resolved_label[:120],
                max_age=180 * 86400,
                path="/",
                samesite="lax",
                secure=Config.IS_PRODUCTION,
                httponly=False,
            )
    else:
        resp.delete_cookie("almond_anon_id", path="/")
        resp.delete_cookie("almond_geo_location", path="/")
        resp.delete_cookie("almond_job_interest", path="/")
    return resp


@app.get("/api/admin/visitor-journeys")
async def api_admin_visitor_journeys(
    request: Request,
    key: Optional[str] = Query(None),
    date: Optional[str] = Query(None),
    filter: Optional[str] = Query("all"),
    limit: Optional[int] = Query(50)
):
    """Serve granular candidate clickstream, geo IT cities, dwell times, and exit drop-off data."""
    _require_admin_api(request, key_param=key)
    data = get_live_session_journeys(date_str=date or "", limit=limit or 50, filter_mode=filter or "all")
    return JSONResponse(content=data)


@app.post("/api/admin/meta-pixel")
async def api_admin_save_meta_pixel(request: Request, payload: dict = Body(...)):
    """Admin endpoint to activate or update Meta Pixel ID dynamically at zero cost."""
    client_ip = _require_admin_api(request, payload=payload, require_csrf=True)
    pid = str(payload.get("pixel_id", "") or "")
    res = set_meta_pixel_id(pid)
    if res.get("status") == "error":
        raise HTTPException(status_code=400, detail=res.get("message"))
    invalidate_crm_cache()
    log_admin_audit("meta_pixel_update", pid or "__DISABLED__", res.get("message", ""), actor_ip=client_ip)
    return res


@app.get("/api/admin/export-users")
async def export_candidates_csv(request: Request, key: Optional[str] = Query(None)):
    """Export all registered candidates as a formula-safe downloadable CSV spreadsheet (audit logged)."""
    client_ip = _require_admin_api(request, key_param=key)

    def _clean_csv(v):
        s = str(v if v is not None else "")
        if s and s[0] in ("=", "+", "-", "@", "\t", "\r"):
            return "'" + s
        return s

    candidates = get_all_users_admin()
    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow(["Candidate ID", "Full Name", "Email", "Account Classification", "Sign-in Provider", "Device / Hardware Model", "Plan", "Pro Status", "Pro Expiration", "Registration Date"])
    for c in candidates:
        writer.writerow([
            _clean_csv(c.get("id", "")),
            _clean_csv(c.get("full_name", "")),
            _clean_csv(c.get("email", "")),
            "Test / Dummy" if c.get("is_dummy") else "Genuine Candidate",
            _clean_csv(c.get("auth_provider", "email")),
            _clean_csv(c.get("device_display", "Desktop / Web Browser")),
            _clean_csv(c.get("plan", "free")),
            "PRO ACTIVE" if c.get("is_paid") else "Free Plan",
            _clean_csv(c.get("paid_until_str", "N/A")),
            _clean_csv(c.get("created_at_str", ""))
        ])

    log_admin_audit("export_csv", "almond_candidates_export.csv", f"rows={len(candidates)}", actor_ip=client_ip)
    csv_content = output.getvalue()
    return Response(
        content=csv_content,
        media_type="text/csv",
        headers={"Content-Disposition": 'attachment; filename="almond_candidates_export.csv"'}
    )


@app.get("/api/pricing")
async def api_get_pricing():
    """Retrieve dynamic multi-tier subscription pricing across all currencies."""
    tiers = get_dynamic_pricing()
    return JSONResponse(content={"success": True, "tiers": tiers})


@app.post("/api/admin/pricing")
async def api_admin_update_pricing(request: Request, payload: dict = Body(...)):
    """Admin endpoint to update pricing, strike base prices, discounts and badges without touching existing VIP validity."""
    client_ip = _require_admin_api(request, payload=payload, require_csrf=True)
    tier_id = str(payload.get("tier_id", "") or "").strip().lower()
    if not tier_id:
        raise HTTPException(status_code=400, detail="Missing required 'tier_id'.")

    try:
        updated_tiers = update_tier_pricing(tier_id, payload)
        invalidate_crm_cache()
        log_admin_audit("pricing_update", tier_id, f"inr={payload.get('inr_price')} usd={payload.get('usd_price')} eur={payload.get('eur_price')} gbp={payload.get('gbp_price')} active={payload.get('is_active')}", actor_ip=client_ip)
        return JSONResponse(content={"success": True, "message": f"Pricing updated for tier '{tier_id}'.", "tiers": updated_tiers})
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.post("/api/admin/grant-vip")
async def api_admin_grant_vip(request: Request, payload: dict = Body(...)):
    """Executive admin endpoint to grant or revoke Pro access for an email address."""
    client_ip = _require_admin_api(request, payload=payload, require_csrf=True)

    email = (payload.get("email") or "").strip().lower()
    if not email or "@" not in email:
        raise HTTPException(status_code=400, detail="A valid candidate email address is required.")

    action = (payload.get("action") or "grant").lower()
    duration_days = int(payload.get("duration_days", 30))

    if action == "revoke":
        res = revoke_vip_from_email(email)
        log_admin_audit("revoke_pro", email, "Revoked Pro access", actor_ip=client_ip)
    else:
        res = grant_vip_to_email(email, duration_days=duration_days, granted_by="Admin Portal")
        log_admin_audit("grant_pro", email, f"Granted {duration_days}d Pro", actor_ip=client_ip)

    refresh_candidate_summary_for_user("", email)
    invalidate_crm_cache()
    return JSONResponse(content=res)


@app.post("/api/admin/send-recovery-offer")
async def api_admin_send_recovery_offer(request: Request, payload: dict = Body(...)):
    """Push a targeted last-chance popup offer and/or limited-offer email to candidates who exited checkout."""
    client_ip = _require_admin_api(request, payload=payload, require_csrf=True)

    email = (payload.get("email") or "").strip().lower()
    if not email or "@" not in email:
        raise HTTPException(status_code=400, detail="Valid candidate email is required.")

    mode = (payload.get("mode") or "both").strip().lower()
    if mode == "cancel":
        dismissed = dismiss_recovery_offer(email)
        log_admin_audit("cancel_reminder", email, "Cancelled pending popup reminder", actor_ip=client_ip)
        return JSONResponse(content={"status": "success", "cancelled": dismissed, "message": f"Cancelled active popup notification for {email}."})

    candidate_name = (payload.get("name") or "Candidate").strip()
    headline = (payload.get("headline") or "Final Offer: Unlock Almond Jobs Pro Today").strip()
    message = (payload.get("message") or "You explored Almond Jobs Pro earlier. Complete your upgrade today to unlock instant direct corporate links before this limited offer ends.").strip()
    discount_badge = (payload.get("discount_badge") or "Account Notification").strip()
    force_show = bool(payload.get("force_show", True))
    cta_text = str(payload.get("cta_text") or "").strip()

    popup_saved = False
    if mode in ("popup", "both"):
        pop_res = set_recovery_offer(
            email, headline=headline, message=message, discount_badge=discount_badge,
            force_show=force_show, cta_text=cta_text
        )
        popup_saved = pop_res.get("status") == "success"

    email_sent = False
    email_err = ""
    if mode in ("email", "both"):
        em_res = send_recovery_offer_email(
            to_email=email,
            candidate_name=candidate_name,
            offer_headline=headline,
            offer_message=message,
        )
        email_sent = bool(em_res.get("delivered"))
        email_err = em_res.get("error", "")

    if mode == "email" and not email_sent:
        raise HTTPException(status_code=400 if "not configured" in email_err.lower() else 500, detail=email_err or "SMTP delivery failed.")

    parts = []
    if popup_saved:
        parts.append("next-visit popup armed")
    if email_sent:
        parts.append("email delivered")
    elif mode == "both" and email_err:
        parts.append(f"email skipped ({email_err})")

    log_admin_audit("send_notification", email, f"mode={mode} popup={popup_saved} mail={email_sent} badge={discount_badge}", actor_ip=client_ip)
    return JSONResponse(content={
        "status": "success",
        "email": email,
        "popup_saved": popup_saved,
        "email_sent": email_sent,
        "smtp_configured": Config.is_smtp_configured(),
        "message": f"Notification updated for {email}: " + (", ".join(parts) or "done"),
    })


@app.post("/api/recovery-offer/dismiss")
async def api_dismiss_recovery_offer(payload: dict = Body(...)):
    token = (payload.get("token") or "").strip()
    email = (payload.get("email") or "").strip().lower()
    if token:
        ud = verify_session_token(token, email=email)
        if ud and ud.get("email"):
            email = ud["email"]
    if email:
        dismiss_recovery_offer(email)
    return JSONResponse(content={"status": "success"})


@app.post("/api/admin/reply-contribution")
async def api_admin_reply_contribution(request: Request, payload: dict = Body(...)):
    """Executive admin endpoint to reply to candidate community contributions."""
    client_ip = _require_admin_api(request, payload=payload, require_csrf=True)

    payment_id = (payload.get("payment_id") or "").strip()
    reply_text = (payload.get("reply") or "").strip()
    if not payment_id or not reply_text:
        raise HTTPException(status_code=400, detail="Payment ID and reply message are required.")

    res = add_admin_reply_to_contribution(payment_id, reply_text)
    if res.get("status") == "error":
        raise HTTPException(status_code=400, detail=res.get("message"))
    log_admin_audit("reply_contribution", payment_id, reply_text[:200], actor_ip=client_ip)
    return JSONResponse(content=res)


@app.post("/api/feedback/submit")
async def api_submit_feedback(payload: dict = Body(...)):
    """Submit candidate feedback, company crawl request, bug report, or hired celebration (mandates Name & Email)."""
    category = payload.get("category", "feature_suggestion")
    rating = int(payload.get("rating", 5) or 5)
    message = str(payload.get("message", "") or "").strip()
    hired_company = str(payload.get("hired_company", "") or "").strip()
    page_url = str(payload.get("page_url", "") or "").strip()
    user_id = str(payload.get("user_id", "") or "").strip()
    user_name = str(payload.get("user_name", "") or "").strip()
    user_email = str(payload.get("user_email", "") or "").strip().lower()

    if not user_name or len(user_name) < 2:
        raise HTTPException(status_code=400, detail="Your Name is required to submit feedback.")
    if not user_email or not re.match(r"^[a-zA-Z0-9_.+-]+@[a-zA-Z0-9-]+\.[a-zA-Z0-9-.]+$", user_email):
        raise HTTPException(status_code=400, detail="A valid Email address is required so our team can respond to you.")
    if not message:
        raise HTTPException(status_code=400, detail="Message cannot be empty.")

    res = save_candidate_feedback(
        user_id=user_id,
        user_email=user_email,
        user_name=user_name,
        category=category,
        rating=rating,
        message=message,
        hired_company=hired_company,
        page_url=page_url
    )
    return JSONResponse(content=res)


@app.get("/api/admin/feedback")
async def api_admin_get_feedback(
    request: Request,
    category: Optional[str] = Query(None),
    status: Optional[str] = Query(None),
    key: Optional[str] = Query(None)
):
    """Retrieve filtered candidate feedback items for Admin inbox."""
    _require_admin_api(request, key_param=key)
    items = get_all_candidate_feedback(category_filter=category, status_filter=status)
    return JSONResponse(content={"status": "success", "feedback": items})


@app.post("/api/admin/feedback/reply")
async def api_admin_reply_feedback(request: Request, payload: dict = Body(...)):
    """Executive admin endpoint to reply to candidate feedback submission."""
    client_ip = _require_admin_api(request, payload=payload, require_csrf=True)

    feedback_id = payload.get("id")
    reply_text = str(payload.get("reply", "") or "").strip()
    if not feedback_id or not reply_text:
        raise HTTPException(status_code=400, detail="Feedback ID and reply message are required.")

    res = reply_to_candidate_feedback(int(feedback_id), reply_text)
    email_sent = False
    email_note = ""
    target_email = (res.get("user_email") or "").strip().lower()
    if target_email and "@" in target_email:
        em_res = send_feedback_reply_email(
            to_email=target_email,
            candidate_name=res.get("user_name") or "Candidate",
            original_message=res.get("original_message") or "",
            admin_reply=reply_text,
        )
        email_sent = bool(em_res.get("delivered"))
        email_note = em_res.get("error", "")
    res["email_sent"] = email_sent
    if email_sent:
        res["message"] = f"Reply saved & emailed directly to {target_email}."
    elif target_email:
        res["message"] = f"Reply saved cleanly (email note: {email_note or 'SMTP not sent'})."
    log_admin_audit("reply_feedback", str(feedback_id), f"to={target_email} emailed={email_sent} reply={reply_text[:140]}", actor_ip=client_ip)
    return JSONResponse(content=res)


@app.get("/api/admin/revenue-analytics")
async def api_admin_get_revenue_analytics(request: Request, key: Optional[str] = Query(None)):
    """Retrieve full revenue telemetry, daily trends, and verified transaction ledger."""
    _require_admin_api(request, key_param=key)
    analytics = get_revenue_analytics()
    return JSONResponse(content={"status": "success", **analytics})


# --- PHASE 2 UNIFIED CRM, CHARTS, HEALTH, CONTROLS & AUDIT ENDPOINTS ---

@app.get("/api/platform-config")
async def api_public_platform_config():
    ctrl = get_platform_controls()
    return JSONResponse(content={
        "banner_enabled": bool(ctrl.get("banner_enabled")),
        "banner_text": ctrl.get("banner_text", ""),
        "banner_type": ctrl.get("banner_type", "promo"),
        "banner_cta_text": ctrl.get("banner_cta_text", ""),
        "banner_cta_url": ctrl.get("banner_cta_url", ""),
        "maintenance_mode": bool(ctrl.get("maintenance_mode")),
        "upsell_mode": ctrl.get("upsell_mode", "standard"),
        "ai_pitch_enabled": bool(ctrl.get("ai_pitch_enabled", True)),
        "cover_letter_enabled": bool(ctrl.get("cover_letter_enabled", True)),
        "pro_paywall_enabled": bool(ctrl.get("pro_paywall_enabled", True)),
        "export_pro_only": bool(ctrl.get("export_pro_only", True)),
        "show_linkedin_jobs": bool(ctrl.get("show_linkedin_jobs", True)),
        "trending_roles": ctrl.get("trending_roles") or [],
    })


@app.get("/api/admin/overview")
async def api_admin_crm_overview(request: Request, window_days: int = Query(30), key: Optional[str] = Query(None)):
    _require_admin_api(request, key_param=key)
    return JSONResponse(content={"status": "success", **get_crm_overview(window_days=window_days)})


@app.get("/api/admin/timeseries")
async def api_admin_crm_timeseries(request: Request, days: int = Query(30), key: Optional[str] = Query(None)):
    _require_admin_api(request, key_param=key)
    return JSONResponse(content={"status": "success", **get_crm_timeseries(days=days)})


@app.get("/api/admin/locations")
async def api_admin_crm_locations(request: Request, window_days: int = Query(90), key: Optional[str] = Query(None)):
    _require_admin_api(request, key_param=key)
    return JSONResponse(content={"status": "success", **get_crm_locations(window_days=window_days)})


@app.get("/api/admin/search-demand")
async def api_admin_crm_search_demand(request: Request, window_days: int = Query(30), key: Optional[str] = Query(None)):
    _require_admin_api(request, key_param=key)
    return JSONResponse(content={"status": "success", **get_crm_search_demand(window_days=window_days)})


@app.get("/api/admin/revenue")
async def api_admin_crm_revenue(request: Request, key: Optional[str] = Query(None)):
    _require_admin_api(request, key_param=key)
    return JSONResponse(content={"status": "success", **get_crm_revenue_summary()})


@app.get("/api/admin/candidates")
async def api_admin_crm_candidates(
    request: Request,
    page: int = Query(1),
    per_page: int = Query(50),
    search: str = Query(""),
    plan: str = Query(""),
    lead_stage: str = Query(""),
    location: str = Query(""),
    role: str = Query(""),
    payment_stage: str = Query(""),
    include_test: bool = Query(False),
    include_deleted: bool = Query(False),
    sort_by: str = Query("last_seen"),
    key: Optional[str] = Query(None)
):
    _require_admin_api(request, key_param=key)
    data = get_crm_candidates_paginated(
        page=page, per_page=per_page, search=search, plan=plan,
        lead_stage=lead_stage, location=location, role=role,
        payment_stage=payment_stage, include_test=include_test,
        include_deleted=include_deleted, sort_by=sort_by
    )
    return JSONResponse(content={"status": "success", **data})


@app.get("/api/admin/candidate/{identifier}")
async def api_admin_crm_candidate_detail(request: Request, identifier: str, key: Optional[str] = Query(None)):
    _require_admin_api(request, key_param=key)
    detail = get_crm_candidate_detail(identifier)
    if not detail:
        raise HTTPException(status_code=404, detail="Candidate not found.")
    return JSONResponse(content={"status": "success", "candidate": detail})


@app.post("/api/admin/candidate/control")
async def api_admin_crm_candidate_control(request: Request, payload: dict = Body(...)):
    client_ip = _require_admin_api(request, payload=payload, require_csrf=True)
    ident = str(payload.get("identifier") or payload.get("email") or payload.get("user_id") or "").strip()
    action = str(payload.get("action") or "").strip().lower()
    if not ident or not action:
        raise HTTPException(status_code=400, detail="identifier and action are required.")

    if action == "suspend":
        res = suspend_user_admin(ident, suspend=True, actor_ip=client_ip)
    elif action == "unsuspend":
        res = suspend_user_admin(ident, suspend=False, actor_ip=client_ip)
    elif action == "force_logout":
        res = force_logout_user_admin(ident, actor_ip=client_ip)
    elif action == "soft_delete":
        res = soft_delete_user_admin(ident, actor_ip=client_ip)
    elif action == "restore":
        res = restore_user_admin(ident, actor_ip=client_ip)
    elif action == "purge":
        res = purge_user_admin(ident, actor_ip=client_ip)
    elif action == "crm_meta":
        tags = payload.get("tags")
        if isinstance(tags, str):
            tags = [t.strip() for t in tags.split(",") if t.strip()]
        res = update_candidate_crm_meta(
            ident,
            notes=payload.get("notes"),
            tags=tags,
            manual_lead_stage=payload.get("manual_lead_stage"),
            actor_ip=client_ip
        )
    else:
        raise HTTPException(status_code=400, detail=f"Unknown candidate control action: {action}")

    if res.get("status") == "error":
        raise HTTPException(status_code=404, detail=res.get("message"))
    return JSONResponse(content=res)


@app.post("/api/admin/candidates/bulk")
async def api_admin_crm_candidates_bulk(request: Request, payload: dict = Body(...)):
    client_ip = _require_admin_api(request, payload=payload, require_csrf=True)
    res = execute_bulk_candidate_action(
        targets=payload.get("targets") or [],
        action=str(payload.get("action") or "").strip().lower(),
        duration_days=int(payload.get("duration_days", 30) or 30),
        value=str(payload.get("value") or ""),
        actor_ip=client_ip,
    )
    if res.get("status") == "error":
        raise HTTPException(status_code=400, detail=res.get("message"))
    return JSONResponse(content=res)


@app.get("/api/admin/sessions-log")
async def api_admin_sessions_log(
    request: Request,
    filter: str = Query("all"),
    search: str = Query(""),
    limit: int = Query(100),
    key: Optional[str] = Query(None),
):
    _require_admin_api(request, key_param=key)
    return JSONResponse(content={"status": "success", **get_sessions_activity_log(filter_mode=filter, search=search, limit=limit)})


@app.get("/api/admin/feeds-health")
async def api_admin_feeds_health(request: Request, key: Optional[str] = Query(None)):
    _require_admin_api(request, key_param=key)
    ctrl = get_platform_controls()
    return JSONResponse(content={
        "status": "success",
        "feeds_health": get_feeds_health_report(),
        "linkedin": get_linkedin_breaker_status(),
        "omni_cache_entries": len(_OMNI_SEARCH_CACHE),
        "show_linkedin_jobs": bool(ctrl.get("show_linkedin_jobs", True)),
        "smtp_configured": Config.is_smtp_configured(),
    })


@app.post("/api/admin/feeds-action")
async def api_admin_feeds_action(request: Request, payload: dict = Body(...)):
    client_ip = _require_admin_api(request, payload=payload, require_csrf=True)
    action = str(payload.get("action") or "").strip().lower()
    if action == "force_resync":
        res = force_admin_sync()
        log_admin_audit("feeds_force_resync", "curated_feeds", res.get("message", ""), actor_ip=client_ip)
        return JSONResponse(content=res)
    elif action == "sync_feed":
        ft = str(payload.get("feed_type") or "").strip()
        res = sync_single_feed_now(ft)
        if res.get("status") == "error":
            raise HTTPException(status_code=400, detail=res.get("message"))
        log_admin_audit("feed_sync_single", ft, res.get("message", ""), actor_ip=client_ip)
        return JSONResponse(content=res)
    elif action == "add_ats_board":
        res = add_and_test_custom_ats_board(payload.get("provider", ""), payload.get("slug", ""), payload.get("company", ""))
        if res.get("status") == "error":
            raise HTTPException(status_code=400, detail=res.get("message"))
        with _OMNI_SEARCH_CACHE_LOCK:
            _OMNI_SEARCH_CACHE.clear()
        log_admin_audit("add_ats_board", f"{payload.get('provider')}:{payload.get('slug')}", res.get("message", ""), actor_ip=client_ip)
        return JSONResponse(content=res)
    elif action == "remove_ats_board":
        res = remove_custom_ats_board(payload.get("provider", ""), payload.get("slug", ""))
        log_admin_audit("remove_ats_board", f"{payload.get('provider')}:{payload.get('slug')}", res.get("message", ""), actor_ip=client_ip)
        return JSONResponse(content=res)
    elif action == "clear_search_cache":
        with _OMNI_SEARCH_CACHE_LOCK:
            cleared = len(_OMNI_SEARCH_CACHE)
            _OMNI_SEARCH_CACHE.clear()
        log_admin_audit("clear_search_cache", "omni_search_cache", f"cleared={cleared}", actor_ip=client_ip)
        return JSONResponse(content={"status": "success", "message": f"Cleared {cleared} cached omni-search result(s)."})
    elif action == "reset_linkedin_breaker":
        res = reset_linkedin_breaker()
        log_admin_audit("reset_linkedin_breaker", "job_engine", res.get("message", ""), actor_ip=client_ip)
        return JSONResponse(content=res)
    raise HTTPException(status_code=400, detail="Unsupported feed action.")


@app.get("/api/admin/controls")
async def api_admin_get_controls(request: Request, key: Optional[str] = Query(None)):
    _require_admin_api(request, key_param=key)
    return JSONResponse(content={"status": "success", "controls": get_platform_controls()})


@app.post("/api/admin/controls")
async def api_admin_update_controls(request: Request, payload: dict = Body(...)):
    client_ip = _require_admin_api(request, payload=payload, require_csrf=True)
    res = update_platform_controls(payload, actor_ip=client_ip)
    if res.get("status") == "error":
        raise HTTPException(status_code=400, detail=res.get("message"))
    return JSONResponse(content=res)


@app.get("/api/admin/audit-log")
async def api_admin_get_audit_log(
    request: Request,
    limit: int = Query(100),
    offset: int = Query(0),
    action: str = Query(""),
    key: Optional[str] = Query(None),
):
    _require_admin_api(request, key_param=key)
    return JSONResponse(content={"status": "success", **get_audit_log(limit=limit, offset=offset, action_filter=action)})


@app.post("/api/upload-resume")
async def upload_resume(
    request: Request,
    file: UploadFile = File(...),
    user_id: Optional[str] = Form(None)
):
    ctrl = get_platform_controls()
    logged_in, paid, acct_key = _resolve_ai_caller(request, user_id or "")
    env_override = os.environ.get("ALMOND_ENFORCE_RESUME_UPLOAD_LIMIT")
    should_enforce = (env_override == "1") if env_override is not None else bool(ctrl.get("enforce_resume_limit", Config.IS_PRODUCTION))
    resume_limit = int(ctrl.get("free_tier_resume_limit") or FREE_RESUME_UPLOAD_LIMIT)
    if should_enforce and ctrl.get("pro_paywall_enabled", True) and not paid:
        if not logged_in:
            client_ip = _get_client_ip(request)
            guest_key = f"guest_resume_{client_ip}"
            q = consume_resume_upload_quota(guest_key, limit=resume_limit)
        else:
            q = consume_resume_upload_quota(acct_key, limit=resume_limit)

        if not q.get("allowed"):
            raise HTTPException(
                status_code=403,
                detail=f"You have reached the Free plan limit of {resume_limit} resume uploads. Upgrade to Pro for unlimited resume matching and deep ATS access."
            )

    raw_bytes = await file.read()
    safe_filename = validate_uploaded_file(file, raw_bytes)

    file_id = f"{uuid.uuid4().hex[:8]}_{safe_filename}"
    saved_path = os.path.join(UPLOAD_DIR, file_id)

    with open(saved_path, "wb") as buffer:
        buffer.write(raw_bytes)

    raw_text = extract_text_from_file(saved_path)
    if not raw_text:
        raise HTTPException(status_code=400, detail="Could not extract text layer from the uploaded file.")

    profile = parse_candidate_profile(raw_text)
    profile["file_name"] = safe_filename
    profile["file_id"] = file_id

    try:
        c_ip, ua, v_name, v_email = _resolve_request_client_and_user(request)
        anon_id = (request.cookies.get("almond_anon_id") or "").strip()
        record_funnel_event(
            event_name="resume_upload",
            client_ip=c_ip,
            user_agent=ua,
            user_name=v_name,
            user_email=v_email,
            anon_id=anon_id,
            is_admin=1 if _is_admin_browser_request(request) else 0,
            is_test=1 if (v_email and is_dummy_email(v_email)) else 0,
            event_props={"file_name": safe_filename, "skills": (profile.get("skills") or [])[:15]},
        )
    except Exception:
        pass

    return JSONResponse(content={"status": "success", "profile": profile})

def _resolve_request_device(request: Request, payload_device: str = "") -> str:
    if payload_device and payload_device.strip():
        return payload_device.strip()
    ua = request.headers.get("user-agent", "")
    model_hint = request.headers.get("sec-ch-ua-model", "").strip('"')
    plat_hint = request.headers.get("sec-ch-ua-platform", "").strip('"')
    plat_ver = request.headers.get("sec-ch-ua-platform-version", "").strip('"')
    dev_info = parse_device_hardware(ua, {"model": model_hint, "platform": plat_hint, "platform_version": plat_ver})
    return dev_info.get("display") or dev_info.get("model") or "Desktop Browser"

@app.post("/api/auth/send-otp")
async def api_send_otp(payload: dict = Body(...)):
    email = payload.get("email", "")
    if not email:
        raise HTTPException(status_code=400, detail="Please enter your personal email address.")
    res = send_signup_otp(email)
    if res.get("status") == "error":
        # If email delivery service is unavailable (e.g. SMTP unconfigured on host),
        # return HTTP 200 with fallback_available: True so frontend automatically proceeds with direct instant signup
        # and never blocks candidates from onboarding!
        if res.get("fallback_available"):
            return JSONResponse(status_code=200, content=res)
        raise HTTPException(status_code=400, detail=res.get("message"))
    return JSONResponse(content=res)

@app.post("/api/auth/verify-otp-and-signup")
async def api_verify_otp_and_signup(request: Request, payload: dict = Body(...)):
    email = payload.get("email", "")
    otp = str(payload.get("otp") or payload.get("otp_code") or "").strip()
    password = payload.get("password", "")
    full_name = payload.get("full_name", "")
    device_model = _resolve_request_device(request, payload.get("device_model", ""))
    if not email or not otp or not password:
        raise HTTPException(status_code=400, detail="Email, verification code, and password are required.")
    res = verify_otp_and_signup(email, otp, password, full_name, device_model=device_model)
    if res.get("status") == "error":
        raise HTTPException(status_code=400, detail=res.get("message"))
    stitch_anon_to_user(request.cookies.get("almond_anon_id", ""), res.get("user_id", ""), res.get("email", email), res.get("full_name", full_name))
    return JSONResponse(content=res)

@app.post("/api/auth/signup")
async def api_signup(request: Request, payload: dict = Body(...)):
    email = payload.get("email", "")
    password = payload.get("password", "")
    full_name = payload.get("full_name", "")
    device_model = _resolve_request_device(request, payload.get("device_model", ""))
    if not email or not password:
        raise HTTPException(status_code=400, detail="Email and password are required.")
    res = signup_user(email, password, full_name, device_model=device_model)
    if res.get("status") == "error":
        raise HTTPException(status_code=400, detail=res.get("message"))
    stitch_anon_to_user(request.cookies.get("almond_anon_id", ""), res.get("user_id", ""), res.get("email", email), res.get("full_name", full_name))
    return JSONResponse(content=res)

@app.post("/api/auth/login")
async def api_login(request: Request, payload: dict = Body(...)):
    email = payload.get("email", "")
    password = payload.get("password", "")
    device_model = _resolve_request_device(request, payload.get("device_model", ""))
    if not email or not password:
        raise HTTPException(status_code=400, detail="Email and password are required.")
    res = login_user(email, password, device_model=device_model)
    if res.get("status") == "error":
        raise HTTPException(status_code=401, detail=res.get("message"))
    anon_id = (request.cookies.get("almond_anon_id") or "").strip()
    stitch_anon_to_user(anon_id, res.get("user_id", ""), res.get("email", email), res.get("full_name", ""))
    try:
        record_funnel_event(
            event_name="login",
            client_ip=_get_client_ip(request),
            user_agent=request.headers.get("user-agent", ""),
            user_name=res.get("full_name", ""),
            user_email=res.get("email", email),
            anon_id=anon_id,
            is_admin=1 if _is_admin_browser_request(request) else 0,
            event_props={"provider": "email", "device": device_model},
        )
    except Exception:
        pass
    return JSONResponse(content=res)


@app.get("/api/auth/google/config")
async def api_google_config():
    return JSONResponse(content={
        "configured": Config.is_google_auth_configured(),
        "client_id": Config.GOOGLE_CLIENT_ID
    })

@app.get("/api/auth/google/login")
async def api_google_login(request: Request):
    if not Config.GOOGLE_CLIENT_ID:
        html_setup = """<!DOCTYPE html>
<html>
<head>
    <meta charset="utf-8">
    <title>Google Sign-In Configuration Required</title>
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <script src="https://cdn.tailwindcss.com"></script>
</head>
<body class="bg-slate-50 text-slate-800 flex items-center justify-center min-h-screen p-4 font-sans">
    <div class="max-w-md w-full bg-white rounded-3xl p-8 shadow-xl border border-slate-200 text-center space-y-4">
        <div class="w-12 h-12 rounded-2xl bg-amber-100 text-amber-700 flex items-center justify-center mx-auto text-xl font-bold">!</div>
        <h2 class="text-xl font-black text-slate-950">Google OAuth Credentials Needed</h2>
        <p class="text-xs text-slate-600 leading-relaxed">
            To enable real Google Account Chooser sign-in, please add your <strong>GOOGLE_CLIENT_ID</strong> and <strong>GOOGLE_CLIENT_SECRET</strong> from Google Cloud Console into <code>platform/.env</code>.
        </p>
        <div class="pt-4 border-t border-slate-100 flex flex-col gap-2">
            <a href="/?login=manual" class="px-5 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-700 text-white font-bold text-xs transition">
                Return to Login with Email & Password
            </a>
            <a href="/" class="text-xs font-semibold text-slate-500 hover:text-slate-800">
                Back to Almond Jobs Home
            </a>
        </div>
    </div>
</body>
</html>"""
        return HTMLResponse(content=html_setup, status_code=200)

    import urllib.parse
    # Construct base redirect uri
    redirect_uri = str(request.url_for("api_google_callback"))
    if request.headers.get("x-forwarded-proto") == "https" or "almondjobs.com" in request.headers.get("host", ""):
        redirect_uri = redirect_uri.replace("http://", "https://")

    params = {
        "client_id": Config.GOOGLE_CLIENT_ID,
        "redirect_uri": redirect_uri,
        "response_type": "code",
        "scope": "openid email profile",
        "prompt": "select_account",
        "access_type": "offline"
    }
    google_auth_url = "https://accounts.google.com/o/oauth2/v2/auth?" + urllib.parse.urlencode(params)
    return RedirectResponse(url=google_auth_url)

@app.get("/api/auth/google/callback")
async def api_google_callback(request: Request, code: str = None, error: str = None):
    if error or not code:
        import urllib.parse
        return RedirectResponse(url="/?auth_error=" + urllib.parse.quote_plus(str(error or "cancelled")))

    import urllib.parse
    import urllib.request
    import json
    import base64

    redirect_uri = str(request.url_for("api_google_callback"))
    if request.headers.get("x-forwarded-proto") == "https" or "almondjobs.com" in request.headers.get("host", ""):
        redirect_uri = redirect_uri.replace("http://", "https://")

    token_url = "https://oauth2.googleapis.com/token"
    token_data = urllib.parse.urlencode({
        "code": code,
        "client_id": Config.GOOGLE_CLIENT_ID,
        "client_secret": Config.GOOGLE_CLIENT_SECRET,
        "redirect_uri": redirect_uri,
        "grant_type": "authorization_code"
    }).encode("utf-8")

    try:
        req = urllib.request.Request(token_url, data=token_data, headers={"Content-Type": "application/x-www-form-urlencoded"})
        with urllib.request.urlopen(req) as resp:
            token_payload = json.loads(resp.read().decode("utf-8"))
    except Exception as e:
        print(f"[AUTH_GOOGLE] Token exchange error: {e}")
        return RedirectResponse(url="/?auth_error=exchange_failed")

    id_token_str = token_payload.get("id_token", "")
    email = ""
    full_name = ""
    google_id = ""

    if id_token_str:
        try:
            token_parts = id_token_str.split(".")
            if len(token_parts) >= 2:
                payload_b64 = token_parts[1] + "=" * (-len(token_parts[1]) % 4)
                jwt_payload = json.loads(base64.urlsafe_b64decode(payload_b64).decode("utf-8"))
                email = jwt_payload.get("email", "").strip().lower()
                full_name = jwt_payload.get("name", "").strip()
                google_id = jwt_payload.get("sub", "").strip()
        except Exception as e:
            print(f"[AUTH_GOOGLE] JWT decode error: {e}")

    # Fallback to UserInfo endpoint if email wasn't in id_token
    access_token = token_payload.get("access_token", "")
    if not email and access_token:
        try:
            userinfo_req = urllib.request.Request(
                "https://www.googleapis.com/oauth2/v3/userinfo",
                headers={"Authorization": f"Bearer {access_token}"}
            )
            with urllib.request.urlopen(userinfo_req) as resp:
                uinfo = json.loads(resp.read().decode("utf-8"))
                email = uinfo.get("email", "").strip().lower()
                full_name = uinfo.get("name", "").strip()
                google_id = uinfo.get("sub", "").strip()
        except Exception as e:
            print(f"[AUTH_GOOGLE] UserInfo fetch error: {e}")

    if not email:
        return RedirectResponse(url="/?auth_error=no_email_returned")

    # Detect device hardware model
    detected_device = _resolve_request_device(request)

    # Log in or register the candidate with exact device logging
    res = login_or_signup_google_user(email, full_name, google_id, device_model=detected_device)
    token = res.get("token", "")
    user_id = res.get("user_id", "")
    full_name = res.get("full_name", full_name or email.split("@")[0])
    is_paid = "true" if res.get("is_paid") else "false"
    is_new_user = bool(res.get("is_new_user"))
    if is_new_user:
        try:
            record_funnel_event(
                event_name="signup",
                user_name=full_name,
                user_email=email,
                meta={"provider": "google"}
            )
        except Exception:
            pass
    is_new_google_js = "1" if is_new_user else "0"

    esc_name = html_lib.escape(str(full_name or ""))
    esc_email = html_lib.escape(str(email or ""))
    js_token = json.dumps(str(token or "")).replace("</", "<\\/")
    js_uid = json.dumps(str(user_id or "")).replace("</", "<\\/")
    js_email = json.dumps(str(email or "")).replace("</", "<\\/")
    js_name = json.dumps(str(full_name or "")).replace("</", "<\\/")
    js_paid = json.dumps(str(is_paid or "false"))

    html_success = f"""<!DOCTYPE html>
<html>
<head>
    <meta charset="utf-8">
    <title>Connecting to Almond Jobs...</title>
</head>
<body style="background:#f8fafc; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; display:flex; align-items:center; justify-content:center; height:100vh; margin:0;">
    <div style="background:white; padding:36px 48px; border-radius:24px; box-shadow:0 20px 40px rgba(0,0,0,0.08); text-align:center; max-width:400px; border:1px solid #e2e8f0;">
        <div style="width:48px; height:48px; border-radius:50%; background:#ecfdf5; color:#059669; display:flex; align-items:center; justify-content:center; font-size:24px; margin:0 auto 16px;">✓</div>
        <h3 style="margin:0 0 6px 0; color:#0f172a; font-size:18px; font-weight:800;">Welcome, {esc_name}</h3>
        <p style="margin:0 0 16px 0; color:#64748b; font-size:13px;">Signed in as <strong>{esc_email}</strong></p>
        <p style="margin:0; color:#94a3b8; font-size:12px;">Opening your Almond Jobs dashboard...</p>
    </div>
    <script>
        try {{
            localStorage.setItem("almond_session_token", {js_token});
            localStorage.setItem("almond_auth_token", {js_token});
            localStorage.setItem("almond_user_id", {js_uid});
            localStorage.setItem("almond_user_email", {js_email});
            localStorage.setItem("almond_user_name", {js_name});
            localStorage.setItem("almond_is_paid", {js_paid});
            sessionStorage.setItem("almond_login_event", "google_success");
            if ("{is_new_google_js}" === "1") sessionStorage.setItem("almond_google_new_signup", "1");
        }} catch(e) {{
            console.error("Storage error:", e);
        }}
        setTimeout(function() {{
            window.location.href = "/?login=success";
        }}, 400);
    </script>
</body>
</html>"""
    resp = HTMLResponse(content=html_success, status_code=200)
    if token:
        resp.set_cookie(key="almond_session_token", value=token, max_age=86400 * 30, samesite="lax")
    return resp

@app.post("/api/auth/google")
async def api_google_auth(request: Request, payload: dict = Body(...)):
    """Cryptographically validate Google One-Tap ID token against Google TokenInfo before issuing session."""
    credential = str(payload.get("credential", "") or "").strip()
    device_model = _resolve_request_device(request, payload.get("device_model", ""))

    if not credential:
        raise HTTPException(status_code=401, detail="Signed Google ID token credential is required.")

    import urllib.parse
    import urllib.request

    email = ""
    full_name = ""
    google_id = ""
    try:
        t_url = "https://oauth2.googleapis.com/tokeninfo?id_token=" + urllib.parse.quote_plus(credential)
        t_req = urllib.request.Request(t_url, headers={"User-Agent": "AlmondJobsAuth/1.0"})
        with urllib.request.urlopen(t_req, timeout=5.0) as t_resp:
            t_info = json.loads(t_resp.read().decode("utf-8"))
        aud = str(t_info.get("aud", "") or "").strip()
        if Config.GOOGLE_CLIENT_ID and aud != Config.GOOGLE_CLIENT_ID:
            raise HTTPException(status_code=401, detail="Google token audience mismatch.")
        email_verified = str(t_info.get("email_verified", "")).lower() in ("true", "1")
        if not email_verified:
            raise HTTPException(status_code=401, detail="Google email address is not verified.")
        email = str(t_info.get("email", "") or "").strip().lower()
        full_name = str(t_info.get("name", "") or "").strip()
        google_id = str(t_info.get("sub", "") or "").strip()
    except HTTPException:
        raise
    except Exception as e:
        print(f"[AUTH_GOOGLE] Token verification error: {e}")
        raise HTTPException(status_code=401, detail="Invalid or expired Google credential.")

    if not email:
        raise HTTPException(status_code=400, detail="Google authentication did not provide a valid email.")

    res = login_or_signup_google_user(email, full_name, google_id, device_model=device_model)
    if res.get("status") == "error":
        raise HTTPException(status_code=400, detail=res.get("message"))
    stitch_anon_to_user(request.cookies.get("almond_anon_id", ""), res.get("user_id", ""), res.get("email", email), res.get("full_name", full_name))
    return JSONResponse(content=res)

@app.post("/api/auth/me")
async def api_me(request: Request, payload: dict = Body(...)):
    token = (payload.get("token") or request.cookies.get("almond_session_token") or "").strip()
    email = (payload.get("email") or "").strip().lower()
    full_name = (payload.get("full_name") or "").strip()

    user_data = None
    if token:
        user_data = verify_session_token(token, email=email, full_name=full_name)

    if user_data:
        actual_id = user_data.get("id") or user_data.get("user_id")
        paid = is_user_paid(actual_id)
        profile = get_user_profile(actual_id) or user_data
        return JSONResponse(content={
            "status": "success",
            "is_authenticated": True,
            "token": user_data.get("token") or token,
            "user_id": actual_id,
            "email": profile.get("email", ""),
            "full_name": profile.get("full_name", ""),
            "age": profile.get("age", 0),
            "gender": profile.get("gender", ""),
            "location": profile.get("location", ""),
            "phone": profile.get("phone", ""),
            "searching_for": profile.get("searching_for", "myself"),
            "account_type": profile.get("account_type", "individual"),
            "plan": profile.get("plan", "free"),
            "plan_tier": profile.get("plan_tier", "1m" if paid else "free"),
            "paid_until": profile.get("paid_until", 0),
            "paid_until_formatted": profile.get("paid_until_formatted", ""),
            "remaining_str": profile.get("remaining_str", ""),
            "is_paid": paid,
            "recovery_offer": (lambda _ro: _ro if (_ro and (not paid or _ro.get("force_show"))) else None)(get_recovery_offer(profile.get("email", ""))),
            "price_inr": Config.PRICE_INR,
            "price_usd": Config.PRICE_USD,
            "vip_price_inr": getattr(Config, "VIP_PRICE_INR", 699),
            "vip_tiers": getattr(Config, "VIP_TIERS", {})
        })

    return JSONResponse(content={
        "status": "success",
        "is_authenticated": False,
        "invalid_token": bool(token),
        "is_paid": False,
        "plan_tier": "free",
        "price_inr": Config.PRICE_INR,
        "price_usd": Config.PRICE_USD,
        "vip_price_inr": getattr(Config, "VIP_PRICE_INR", 699),
        "vip_tiers": getattr(Config, "VIP_TIERS", {})
    })

@app.post("/api/auth/profile")
async def api_update_candidate_profile(request: Request, payload: dict = Body(...)):
    """Save candidate intake and profile fields (name, age, gender, location, phone, search intent)."""
    token = (payload.get("token") or request.cookies.get("almond_session_token") or "").strip()
    if not token:
        raise HTTPException(status_code=401, detail="Authentication session required.")
    user_data = verify_session_token(token)
    if not user_data:
        raise HTTPException(status_code=401, detail="Invalid or expired session token.")

    uid = str(user_data.get("id") or user_data.get("user_id") or "")
    email = str(user_data.get("email") or "").strip().lower()
    updated = update_user_profile_details(
        user_id=uid,
        full_name=payload.get("full_name"),
        age=payload.get("age"),
        gender=payload.get("gender"),
        location=payload.get("location"),
        phone=payload.get("phone"),
        searching_for=payload.get("searching_for"),
        account_type=payload.get("account_type"),
    )
    refresh_candidate_summary_for_user(uid, email)
    invalidate_crm_cache()
    try:
        c_ip, ua, _, _ = _resolve_request_client_and_user(request)
        record_funnel_event(
            event_name="profile_updated",
            client_ip=c_ip,
            user_agent=ua,
            user_name=updated.get("full_name", ""),
            user_email=email,
            anon_id=(request.cookies.get("almond_anon_id") or "").strip(),
            is_admin=1 if _is_admin_browser_request(request) else 0,
            is_test=1 if is_dummy_email(email) else 0,
            event_props={
                "location": updated.get("location", ""),
                "searching_for": updated.get("searching_for", ""),
                "account_type": updated.get("account_type", ""),
            },
        )
    except Exception:
        pass
    return JSONResponse(content={"status": "success", "profile": updated})


@app.post("/api/auth/delete-account")
async def api_delete_account(request: Request, payload: dict = Body(...)):
    """Self-serve GDPR/CCPA account erasure for authenticated candidates."""
    token = (payload.get("token") or request.cookies.get("almond_session_token") or "").strip()
    if not token:
        raise HTTPException(status_code=401, detail="Authentication session required to delete your account.")
    user_data = verify_session_token(token)
    if not user_data:
        raise HTTPException(status_code=401, detail="Invalid or expired session token.")
    uid = str(user_data.get("id") or user_data.get("user_id") or "").strip()
    email = str(user_data.get("email") or "").strip().lower()
    res = delete_user_account(uid, email=email)
    if res.get("status") == "error":
        raise HTTPException(status_code=500, detail=res.get("message"))
    response = JSONResponse(content=res)
    response.delete_cookie("almond_session_token")
    return response

@app.get("/api/contributions/recent")
async def api_recent_contributions(limit: int = Query(50, ge=1, le=100)):
    items = get_recent_contributions(limit=limit)
    return JSONResponse(content={"status": "success", "contributions": items})

_USED_HUMAN_NONCES: dict = {}
_HUMAN_NONCE_LOCK = threading.Lock()


def _sign_human_payload(data_str: str) -> str:
    secret = (AUTH_SECRET_KEY or Config.ADMIN_SECRET_KEY or "almond-shield").encode("utf-8")
    return hmac.new(secret, data_str.encode("utf-8"), hashlib.sha256).hexdigest()


@app.get("/api/security/human-challenge")
async def api_get_human_challenge():
    """Issue a short-lived HMAC-signed anti-bot checkbox challenge for the current session."""
    ts = int(time.time())
    nonce = secrets.token_hex(12)
    sig = _sign_human_payload(f"hc:{ts}:{nonce}")
    return JSONResponse(content={"status": "success", "challenge": {"ts": ts, "nonce": nonce, "sig": sig}})


@app.post("/api/security/verify-human")
async def api_verify_human_session(request: Request, payload: dict = Body(default={})):
    """
    Session-level Human Presence and Anti-Bot Verification Endpoint.
    Enforces trusted checkbox clicks, HMAC challenge verification against replay, and timing bounds.
    """
    if payload.get("is_trusted") is False:
        raise HTTPException(status_code=403, detail="Untrusted automated interaction rejected.")

    challenge = payload.get("challenge")
    if isinstance(challenge, dict):
        try:
            ts = int(challenge.get("ts") or 0)
            nonce = str(challenge.get("nonce") or "").strip()
            sig = str(challenge.get("sig") or "").strip()
        except (TypeError, ValueError):
            raise HTTPException(status_code=403, detail="Malformed security challenge.")
        now = int(time.time())
        if not nonce or not sig or (now - ts) > 600 or (ts - now) > 60:
            raise HTTPException(status_code=403, detail="Expired security challenge. Please reload.")
        expected = _sign_human_payload(f"hc:{ts}:{nonce}")
        if not hmac.compare_digest(expected, sig):
            raise HTTPException(status_code=403, detail="Invalid security challenge signature.")
        with _HUMAN_NONCE_LOCK:
            if len(_USED_HUMAN_NONCES) > 5000:
                cutoff = now - 650
                for k in [k for k, exp_ts in _USED_HUMAN_NONCES.items() if exp_ts < cutoff]:
                    _USED_HUMAN_NONCES.pop(k, None)
            if nonce in _USED_HUMAN_NONCES:
                raise HTTPException(status_code=403, detail="Security challenge replay rejected.")
            _USED_HUMAN_NONCES[nonce] = now

    hold_duration_ms = payload.get("hold_duration_ms")
    if hold_duration_ms is not None:
        try:
            val = float(hold_duration_ms)
            if val < 800 or val > 5000:
                raise HTTPException(status_code=400, detail="Invalid verification telemetry duration.")
        except (ValueError, TypeError):
            raise HTTPException(status_code=400, detail="Malformed telemetry parameters.")

    human_sig = f"hv.{int(time.time())}.{secrets.token_hex(8)}"
    human_mac = _sign_human_payload(human_sig)
    response = JSONResponse(content={"status": "success", "verified": True})
    response.set_cookie(
        key="almond_human_verified",
        value="1",
        httponly=False,
        samesite="lax",
        secure=request.url.scheme == "https" or Config.IS_PRODUCTION
    )
    response.set_cookie(
        key="almond_human_sig",
        value=f"{human_sig}.{human_mac}",
        httponly=True,
        samesite="lax",
        secure=request.url.scheme == "https" or Config.IS_PRODUCTION
    )
    return response

@app.post("/api/payment/create-order")
@app.post("/api/create-order")
async def api_create_order(payload: dict = Body(...)):
    token = str(payload.get("token", "") or "")
    user_id = str(payload.get("user_id", "") or "")
    if token:
        user_data = verify_session_token(token)
        if user_data:
            user_id = user_data.get("id") or user_data.get("user_id") or user_id
    currency = str(payload.get("currency", "INR") or "INR")
    receipt = payload.get("receipt")
    plan_name = str(payload.get("plan_name", "") or "")
    purchase_type = str(payload.get("purchase_type", "vip_pass") or "vip_pass")

    try:
        if payload.get("amount") is not None:
            amount_paise = int(payload.get("amount"))
        else:
            default_inr = Config.VIP_TEST_PRICE_INR if purchase_type == "vip_pass" else Config.PRICE_INR
            amount_inr = int(payload.get("amount_inr", default_inr))
            amount_paise = amount_inr * 100
    except (TypeError, ValueError):
        raise HTTPException(status_code=400, detail="Invalid payment amount.")

    if amount_paise < 100:
        raise HTTPException(status_code=400, detail="Minimum order amount is 100 paise (INR 1.00).")

    amount_inr_param = int(payload.get("amount_inr", 0)) or (int(amount_paise / 100) if currency == "INR" else 485)
    res = create_razorpay_order(
        user_id=user_id,
        amount_inr=amount_inr_param,
        amount_paise=amount_paise,
        currency=currency,
        receipt=receipt,
        plan_name=plan_name,
        purchase_type=purchase_type,
    )
    if res.get("status") == "error":
        raise HTTPException(status_code=res.get("http_status", 500), detail=res.get("message"))
    return JSONResponse(content=res)

@app.post("/api/payment/verify")
@app.post("/api/verify-payment")
async def api_verify_payment(payload: dict = Body(...)):
    token = str(payload.get("token", "") or "")
    user_id = str(payload.get("user_id", "") or "")
    candidate_email = str(payload.get("email", "") or "").strip().lower()
    if token:
        user_data = verify_session_token(token)
        if user_data:
            user_id = user_data.get("id") or user_data.get("user_id") or user_id
            if not candidate_email and user_data.get("email"):
                candidate_email = user_data.get("email").strip().lower()
    order_id = str(payload.get("order_id") or payload.get("razorpay_order_id") or "").strip()
    payment_id = str(payload.get("payment_id") or payload.get("razorpay_payment_id") or "").strip()
    signature = str(payload.get("signature") or payload.get("razorpay_signature") or "").strip()
    plan_name = str(payload.get("plan_name", "") or "")
    purchase_type = str(payload.get("purchase_type", "vip_pass") or "vip_pass")

    try:
        if payload.get("amount_inr") is not None:
            amount_inr = int(payload.get("amount_inr"))
        elif payload.get("amount") is not None:
            amount_inr = int(int(payload.get("amount")) / 100)
        else:
            amount_inr = Config.PRICE_INR
    except (TypeError, ValueError):
        amount_inr = Config.PRICE_INR

    if not order_id or not payment_id or not signature:
        raise HTTPException(
            status_code=400,
            detail="Missing payment verification fields (razorpay_order_id, razorpay_payment_id, razorpay_signature).",
        )

    supporter_name = payload.get("supporter_name", "")
    supporter_message = payload.get("supporter_message", "")
    currency = str(payload.get("currency", "INR") or "INR").upper()
    res = verify_razorpay_signature(
        user_id, order_id, payment_id, signature, amount_inr, plan_name,
        purchase_type=purchase_type,
        supporter_name=supporter_name,
        supporter_message=supporter_message,
        currency=currency,
        payer_email=candidate_email
    )
    if res.get("status") == "error":
        raise HTTPException(status_code=res.get("http_status", 400), detail=res.get("message"))
    return JSONResponse(content=res)

@app.post("/api/razorpay/webhook")
async def api_razorpay_webhook(request: Request):
    """
    Asynchronous server-to-server webhook from Razorpay for transaction recovery.
    Ensures candidate VIP grants and payments are recorded even if client browser
    crashes or disconnects before frontend verification executes.
    """
    webhook_secret = (getattr(Config, "RAZORPAY_WEBHOOK_SECRET", "") or getattr(Config, "RAZORPAY_KEY_SECRET", "") or "").strip()
    signature = request.headers.get("X-Razorpay-Signature", "").strip()

    raw_body = await request.body()
    if not raw_body:
        raise HTTPException(status_code=400, detail="Empty webhook payload.")

    # 1. Verify HMAC-SHA256 signature if webhook secret is configured
    if webhook_secret and not webhook_secret.startswith("test_secret_"):
        expected_sig = hmac.new(webhook_secret.encode("utf-8"), raw_body, hashlib.sha256).hexdigest()
        if not hmac.compare_digest(expected_sig, signature):
            print("[WEBHOOK] Warning: Invalid Razorpay webhook signature rejected.")
            raise HTTPException(status_code=400, detail="Invalid webhook signature.")

    # 2. Parse payload
    try:
        event_data = json.loads(raw_body.decode("utf-8"))
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"Malformed JSON: {e}")

    event = event_data.get("event", "")
    payload = event_data.get("payload", {})
    payment_entity = payload.get("payment", {}).get("entity", {})

    if event in ["payment.captured", "order.paid"] and payment_entity:
        payment_id = payment_entity.get("id", "")
        order_id = payment_entity.get("order_id", "")
        amount_paise = payment_entity.get("amount", 0)
        amount_inr = int(amount_paise / 100) if amount_paise else 0
        payer_email = (payment_entity.get("email") or "").strip().lower()
        notes = payment_entity.get("notes") or {}
        plan_name = notes.get("plan_name") or "Almond Jobs Pro"
        user_id = notes.get("user_id") or payer_email or "guest"
        purchase_type = notes.get("purchase_type") or "vip_pass"

        if purchase_type == "contribution":
            record_contribution_payment(
                user_id=user_id,
                payment_id=payment_id,
                order_id=order_id,
                amount_inr=amount_inr,
                plan_name=plan_name,
                supporter_name=notes.get("supporter_name", ""),
                supporter_message=notes.get("supporter_message", ""),
                currency=payment_entity.get("currency", "INR")
            )
        else:
            # Idempotently record payment & grant VIP access
            record_successful_payment(
                user_id=user_id,
                payment_id=payment_id,
                order_id=order_id,
                amount_inr=amount_inr,
                plan_name=plan_name
            )
            if payer_email:
                duration_days = 180 if "180" in plan_name.lower() or amount_inr >= 2500 else (90 if "90" in plan_name.lower() or amount_inr >= 1500 else 30)
                grant_vip_to_email(
                    payer_email,
                    duration_days=duration_days,
                    granted_by="razorpay_webhook",
                    notes=f"Processed via webhook event {event} (order {order_id})"
                )

        print(f"[WEBHOOK] Successfully recovered transaction {payment_id} for {payer_email or user_id}.")

    return JSONResponse(content={"status": "ok", "event": event})

def _resolve_authenticated_kanban_user(request: Request, payload: dict) -> Optional[str]:
    token = (payload.get("token") or request.cookies.get("almond_session_token") or "").strip()
    if not token:
        return None
    user_data = verify_session_token(token)
    if not user_data:
        return None
    return user_data.get("id") or user_data.get("user_id")

@app.post("/api/kanban/get")
async def api_get_kanban(request: Request, payload: dict = Body(...)):
    user_id = _resolve_authenticated_kanban_user(request, payload)
    if not user_id:
        return JSONResponse(status_code=401, content={"status": "error", "detail": "Authentication required"})
    data = get_user_kanban(user_id)
    return JSONResponse(content={"status": "success", "kanban": data})

@app.post("/api/kanban/sync")
async def api_sync_kanban(request: Request, payload: dict = Body(...)):
    user_id = _resolve_authenticated_kanban_user(request, payload)
    if not user_id:
        return JSONResponse(status_code=401, content={"status": "error", "detail": "Authentication required"})
    kanban = payload.get("kanban", {})
    updated = sync_full_kanban(user_id, kanban)
    return JSONResponse(content={"status": "success", "kanban": updated})

@app.post("/api/kanban/add")
async def api_add_kanban(request: Request, payload: dict = Body(...)):
    user_id = _resolve_authenticated_kanban_user(request, payload)
    if not user_id:
        return JSONResponse(status_code=401, content={"status": "error", "detail": "Authentication required"})
    application = payload.get("application", {})
    res = save_user_kanban_application(user_id, application)
    return JSONResponse(content={"status": "success", "result": res})

def _is_request_authenticated(request: Optional[Request], user_id: str = "") -> bool:
    """Verify whether the caller is a genuinely signed-in candidate (cookie, bearer token, or registered profile)."""
    if request is not None:
        sess_cookie = request.cookies.get("almond_session_token", "").strip()
        if sess_cookie and verify_session_token(sess_cookie):
            return True
        auth_hdr = request.headers.get("authorization", "").strip()
        if auth_hdr.lower().startswith("bearer "):
            tok = auth_hdr[7:].strip()
            if tok and verify_session_token(tok):
                return True
    uid = (user_id or "").strip()
    if uid and not uid.startswith("cand_") and uid != "guest":
        if get_user_profile(uid):
            return True
    return False


_CF_COUNTRY_NAMES = {
    "IN": "India", "US": "United States", "GB": "United Kingdom", "UK": "United Kingdom",
    "CA": "Canada", "DE": "Germany", "FR": "France", "NL": "Netherlands", "SG": "Singapore",
    "AE": "UAE", "AU": "Australia", "IE": "Ireland", "NZ": "New Zealand",
    "ES": "Spain", "IT": "Italy", "PT": "Portugal", "BE": "Belgium",
    "AT": "Austria", "CH": "Switzerland", "SE": "Sweden", "NO": "Norway",
    "DK": "Denmark", "FI": "Finland", "PL": "Poland", "CZ": "Czechia",
    "RO": "Romania", "HR": "Croatia", "JP": "Japan", "KR": "South Korea",
    "TW": "Taiwan", "HK": "Hong Kong", "MY": "Malaysia", "ID": "Indonesia",
    "PH": "Philippines", "TH": "Thailand", "VN": "Vietnam", "SA": "Saudi Arabia",
    "QA": "Qatar", "IL": "Israel", "BR": "Brazil", "MX": "Mexico",
    "AR": "Argentina", "CO": "Colombia", "ZA": "South Africa", "NG": "Nigeria",
    "KE": "Kenya", "EG": "Egypt"
}

def _get_or_compute_omni_feed(
    q: str = "",
    location: str = "all",
    category: str = "All",
    effective_min_lpa: float = 0.0,
    work_mode: str = "all",
    contract_type: str = "all",
    skills_list=None,
    match_resume: bool = False,
    target_role: Optional[str] = None,
    max_days: int = 0,
    sort_by: str = "best_match",
    limit: int = 15,
    offset: int = 0,
    refresh: bool = False,
    user_paid: bool = False,
    user_logged_in: bool = False,
    effective_country: str = "",
    feed_nonce: str = "",
    experience_years: Optional[int] = None
):
    if refresh:
        trigger_live_refresh(force=True)
        with _OMNI_SEARCH_CACHE_LOCK:
            _OMNI_SEARCH_CACHE.clear()

    # Keep guest feed_nonce deterministic per country so first-time landings hit cache in sub-milliseconds
    cache_nonce = feed_nonce if (user_logged_in and not user_paid) else ("guest" if not user_paid else "")
    cache_key = (
        get_feeds_version(),
        (q or "").strip().lower(),
        category,
        (location or "all").strip().lower(),
        effective_min_lpa,
        work_mode,
        contract_type,
        tuple(sorted(skills_list)) if skills_list else (),
        match_resume,
        (target_role or "").strip().lower(),
        max_days,
        (sort_by or "best_match").strip().lower(),
        min(limit, 100),
        offset,
        user_paid,
        user_logged_in,
        effective_country.lower() if not user_paid else "",
        cache_nonce,
        experience_years
    )
    now = time.time()
    if not refresh:
        with _OMNI_SEARCH_CACHE_LOCK:
            if cache_key in _OMNI_SEARCH_CACHE:
                entry = _OMNI_SEARCH_CACHE[cache_key]
                if now - entry["timestamp"] < _OMNI_SEARCH_CACHE_TTL:
                    return entry["data"]

    res = omni_search_all_feeds(
        query=q,
        category=category,
        location=location,
        min_package_lpa=effective_min_lpa,
        work_mode=work_mode,
        contract_type=contract_type,
        skills=skills_list,
        match_resume=match_resume,
        target_role=target_role,
        max_days=max_days,
        sort_by=sort_by,
        limit=min(limit, 100),
        offset=offset,
        user_is_paid=user_paid,
        user_is_logged_in=user_logged_in,
        user_country=effective_country,
        feed_nonce=cache_nonce,
        experience_years=experience_years
    )

    with _OMNI_SEARCH_CACHE_LOCK:
        if len(_OMNI_SEARCH_CACHE) > _OMNI_SEARCH_CACHE_MAX:
            oldest_keys = sorted(_OMNI_SEARCH_CACHE.keys(), key=lambda k: _OMNI_SEARCH_CACHE[k]["timestamp"])[:500]
            for k in oldest_keys:
                del _OMNI_SEARCH_CACHE[k]
        _OMNI_SEARCH_CACHE[cache_key] = {"timestamp": now, "data": res}
    return res


@app.get("/api/omni-search")
async def api_omni_search(
    request: Request,
    q: str = Query(""),
    location: str = Query("all"),
    category: str = Query("All"),
    min_lpa: float = Query(0.0),
    min_package_lpa: Optional[float] = Query(None),
    work_mode: str = Query("all"),
    contract_type: str = Query("all"),
    skills: Optional[str] = Query(None),
    match_resume: bool = Query(False),
    target_role: Optional[str] = Query(None),
    max_days: int = Query(0),
    sort_by: str = Query("best_match"),
    limit: int = Query(15),
    offset: int = Query(0),
    refresh: bool = Query(False),
    geo_country: str = Query(""),
    feed_nonce: str = Query(""),
    user_id: Optional[str] = Query(None),
    experience_years: Optional[int] = Query(None)
):
    """Unified instant discovery query across live corporate portals & curated feeds."""
    skills_list = [s.strip().lower() for s in skills.split(",") if s.strip()] if skills else None
    effective_min_lpa = max(min_lpa, min_package_lpa or 0.0)
    ctrl = get_platform_controls()
    aliases = ctrl.get("role_aliases") or {}
    q_clean_low = (q or "").strip().lower()
    effective_q = aliases.get(q_clean_low, q) if q_clean_low in aliases else q
    user_logged_in = _is_request_authenticated(request, user_id or "")
    user_paid = (is_user_paid(user_id) if (user_logged_in and user_id) else False) or (not bool(ctrl.get("pro_paywall_enabled", True)))
    cf_cc = (request.headers.get("cf-ipcountry") or request.headers.get("x-country-code") or "").strip().upper()
    effective_country = (geo_country or "").strip() or _CF_COUNTRY_NAMES.get(cf_cc, "")

    res = await asyncio.to_thread(
        _get_or_compute_omni_feed,
        q=effective_q,
        location=location,
        category=category,
        effective_min_lpa=effective_min_lpa,
        work_mode=work_mode,
        contract_type=contract_type,
        skills_list=skills_list,
        match_resume=match_resume,
        target_role=target_role,
        max_days=max_days,
        sort_by=sort_by,
        limit=limit,
        offset=offset,
        refresh=refresh,
        user_paid=user_paid,
        user_logged_in=user_logged_in,
        effective_country=effective_country,
        feed_nonce=feed_nonce,
        experience_years=experience_years
    )
    try:
        search_txt = (q or target_role or "").strip()
        if offset == 0 and feed_nonce != "boot" and (search_txt or (location and location != "all") or category != "All" or match_resume):
            c_ip, ua, v_name, v_email = _resolve_request_client_and_user(request)
            items_list = res.get("items") or res.get("jobs") or []
            record_funnel_event(
                event_name="search_query",
                client_ip=c_ip,
                user_agent=ua,
                user_name=v_name,
                user_email=v_email,
                anon_id=(request.cookies.get("almond_anon_id") or "").strip(),
                is_admin=1 if _is_admin_browser_request(request) else 0,
                is_test=1 if (v_email and is_dummy_email(v_email)) else 0,
                event_props={
                    "query": search_txt or category,
                    "location": location,
                    "exp": experience_years,
                    "min_lpa": effective_min_lpa,
                    "work_mode": work_mode,
                    "result_count": len(items_list),
                },
            )
    except Exception:
        pass
    return JSONResponse(content={"status": "success", "result": res})


@app.get("/api/latest-showcase")
async def api_latest_showcase(
    request: Request,
    q: str = Query(""),
    provider: str = Query("all"),
    limit: int = Query(20),
    offset: int = Query(0),
    user_id: Optional[str] = Query(None)
):
    """Hiring.cafe-style newest-first 2-row homepage job strip endpoint supporting infinite pagination."""
    user_logged_in = _is_request_authenticated(request, user_id or "")
    user_paid = is_user_paid(user_id) if (user_logged_in and user_id) else False
    res = get_latest_showcase_feed(
        query=q,
        provider_filter=provider,
        limit=limit,
        offset=offset,
        user_is_paid=user_paid,
        user_is_logged_in=user_logged_in
    )
    return JSONResponse(content={"status": "success", "result": res})


@app.post("/api/find-jobs")
async def find_jobs(request: Request, payload: dict = Body(...)):
    profile = payload.get("profile")
    preferences = payload.get("preferences", {})
    user_id = payload.get("user_id", "")
    user_logged_in = _is_request_authenticated(request, user_id or "")
    if not profile:
        profile = {
            "name": "Direct Candidate",
            "role": preferences.get("role") or "Software Engineer / Professional",
            "skills": ["Software", "Engineering", "Python", "Problem Solving", "Cloud"],
            "yoe": 2
        }

    # Concurrency limiter to protect thread pool from simultaneous bot attacks
    if not acquire_search_slot():
        raise HTTPException(
            status_code=429, 
            detail="Platform is experiencing high query volume. Please try again in a few seconds."
        )

    try:
        user_is_paid = is_user_paid(user_id) if (user_logged_in and user_id) else False
        cache_key = _get_skills_fingerprint(profile, preferences)

        ats_jobs = None
        linkedin_jobs = None
        founder_jobs = None

        with _API_SEARCH_CACHE_LOCK:
            cached = _API_SEARCH_CACHE.get(cache_key)
            if cached and (time.time() - cached.get("timestamp", 0) < _API_SEARCH_CACHE_TTL):
                cached_data = cached["data"]
                ats_jobs = [dict(j) for j in cached_data.get("ats_jobs", [])]
                linkedin_jobs = [dict(j) for j in cached_data.get("linkedin_jobs", [])]
                founder_jobs = [dict(j) for j in cached_data.get("founder_jobs", [])]

        if ats_jobs is None:
            result = search_matching_jobs(profile, preferences)
            ats_jobs = result.get("ats_jobs", [])
            linkedin_jobs = result.get("linkedin_jobs", [])

            founder_jobs = []
            try:
                founder_jobs = fetch_hn_founder_jobs(profile, preferences)
            except Exception as fe:
                print(f"[SEARCH] Founder direct fetch error: {fe}")

            with _API_SEARCH_CACHE_LOCK:
                _API_SEARCH_CACHE[cache_key] = {
                    "timestamp": time.time(),
                    "data": {
                        "ats_jobs": [dict(j) for j in ats_jobs],
                        "linkedin_jobs": [dict(j) for j in linkedin_jobs],
                        "founder_jobs": [dict(j) for j in founder_jobs]
                    }
                }

        # Latest feed gating (Today through 4 days ago requires active VIP Pass; guests sign up first)
        apply_vip_latest_feed_lock(ats_jobs, user_is_paid=user_is_paid, user_is_logged_in=user_logged_in)
        apply_vip_latest_feed_lock(linkedin_jobs, user_is_paid=user_is_paid, user_is_logged_in=user_logged_in)
        apply_vip_latest_feed_lock(founder_jobs, user_is_paid=user_is_paid, user_is_logged_in=user_logged_in)

        return JSONResponse(content={
            "status": "success", 
            "total": len(ats_jobs), 
            "jobs": ats_jobs,
            "linkedin_jobs": linkedin_jobs,
            "founder_jobs": founder_jobs,
            "is_paid": user_is_paid,
            "price_inr": Config.PRICE_INR,
            "price_usd": Config.PRICE_USD,
            "vip_price_inr": getattr(Config, "VIP_PRICE_INR", 699)
        })
    finally:
        release_search_slot()

@app.post("/api/find-linkedin-jobs")
async def find_linkedin_jobs(request: Request, payload: dict = Body(...)):
    profile = payload.get("profile")
    preferences = payload.get("preferences", {})
    offset = int(payload.get("offset", 0))
    limit = int(payload.get("limit", 10))
    if not profile:
        raise HTTPException(status_code=400, detail="Candidate profile is required.")

    if not acquire_search_slot():
        raise HTTPException(
            status_code=429, 
            detail="Platform is experiencing high query volume. Please try again in a few seconds."
        )

    try:
        user_id = str(payload.get("user_id", "") or "")
        user_logged_in = _is_request_authenticated(request, user_id)
        user_is_paid = is_user_paid(user_id) if (user_logged_in and user_id) else False
        li_jobs, has_more, total_found = fetch_linkedin_postings(profile, preferences, limit=limit, offset=offset)
        li_jobs = [dict(j) for j in li_jobs]
        apply_vip_latest_feed_lock(li_jobs, user_is_paid=user_is_paid, user_is_logged_in=user_logged_in)
        return JSONResponse(content={
            "status": "success", 
            "total": total_found, 
            "jobs": li_jobs,
            "has_more": has_more,
            "offset": offset + len(li_jobs)
        })
    finally:
        release_search_slot()

def _resolve_ai_caller(request: Request, user_id: str = "") -> tuple:
    """Resolve authenticated account identity and Pro entitlement for AI tools & Pro-only exports."""
    uid = (user_id or "").strip()
    sess_cookie = request.cookies.get("almond_session_token", "").strip()
    if sess_cookie:
        tok_uid = _extract_uid_from_token(verify_session_token(sess_cookie))
        if tok_uid:
            uid = tok_uid
    if not uid or uid.startswith("cand_") or uid == "guest":
        return False, False, ""
    prof = get_user_profile(uid)
    if not prof:
        return False, False, ""
    email = (prof.get("email") or "").strip().lower()
    acct_key = email or uid.lower()
    paid = bool(prof.get("is_paid")) or is_user_paid(uid)
    return True, paid, acct_key


def _authorize_ai_tool_usage(request: Request, payload: dict, tool_type: str) -> dict:
    """Enforce runtime AI controls and Free tier quota; Unlimited for Pro."""
    ctrl = get_platform_controls()
    if tool_type == "pitch" and not ctrl.get("ai_pitch_enabled", True):
        raise HTTPException(status_code=503, detail="AI STAR Pitch generator is temporarily disabled by an administrator.")
    if tool_type == "cover_letter" and not ctrl.get("cover_letter_enabled", True):
        raise HTTPException(status_code=503, detail="AI Cover Letter generator is temporarily disabled by an administrator.")

    ai_limit = int(ctrl.get("free_tier_ai_limit") if ctrl.get("free_tier_ai_limit") is not None else FREE_AI_GENERATION_LIMIT)
    user_id = str(payload.get("user_id", "") or "")
    logged_in, paid, acct_key = _resolve_ai_caller(request, user_id)
    if not ctrl.get("pro_paywall_enabled", True):
        paid = True
    try:
        c_ip, ua, v_name, v_email = _resolve_request_client_and_user(request)
        record_funnel_event(
            event_name="feature_click",
            client_ip=c_ip,
            user_agent=ua,
            user_name=v_name,
            user_email=v_email,
            anon_id=(request.cookies.get("almond_anon_id") or "").strip(),
            is_admin=1 if _is_admin_browser_request(request) else 0,
            is_test=1 if (v_email and is_dummy_email(v_email)) else 0,
            event_props={"feature": tool_type},
        )
    except Exception:
        pass
    if not logged_in:
        client_ip = _get_client_ip(request)
        guest_key = f"guest_{client_ip}"
        q = consume_ai_generation_quota(guest_key, tool_type, limit=ai_limit)
        if not q.get("allowed"):
            raise HTTPException(
                status_code=403,
                detail="You have used your free sample AI generations. Please create a free account to unlock 10 full AI Pitches & Cover Letters."
            )
        return {"is_paid": False, "is_guest": True, "quota": q}
    if paid:
        return {"is_paid": True, "quota": {"limit": None, "remaining": None, "unlimited": True}}

    q = consume_ai_generation_quota(acct_key, tool_type, limit=ai_limit)
    if not q.get("allowed"):
        label = "AI STAR Interview Pitches" if tool_type == "pitch" else "AI Tailored Cover Letters"
        raise HTTPException(
            status_code=403,
            detail=f"You have used all {ai_limit} free {label} on this account. Upgrade to Pro for unlimited access."
        )
    return {"is_paid": False, "quota": q}


@app.get("/api/ai-quota")
async def api_get_ai_quota(request: Request, user_id: Optional[str] = Query(None)):
    """Return remaining Free tier AI generation quota (10 pitches, 10 cover letters) or Unlimited for Pro."""
    logged_in, paid, acct_key = _resolve_ai_caller(request, user_id or "")
    if not logged_in:
        return {"status": "guest", "limit": FREE_AI_GENERATION_LIMIT, "is_paid": False}
    if paid:
        return {"status": "success", "is_paid": True, "unlimited": True}
    return {"status": "success", "is_paid": False, "unlimited": False, **get_ai_quota_status(acct_key)}


@app.post("/api/get-pitch")
async def get_pitch(request: Request, payload: dict = Body(...)):
    gate = _authorize_ai_tool_usage(request, payload, "pitch")
    profile = payload.get("profile") or {}
    job = payload.get("job") or {}
    pitch = generate_star_pitch(profile, job)
    return JSONResponse(content={"status": "success", "pitch": pitch, "quota": gate["quota"], "is_paid": gate["is_paid"]})


@app.post("/api/get-cover-letter")
async def get_cover_letter(request: Request, payload: dict = Body(...)):
    gate = _authorize_ai_tool_usage(request, payload, "cover_letter")
    profile = payload.get("profile") or {}
    job = payload.get("job") or {}
    cover_letter = generate_tailored_cover_letter(profile, job)
    return JSONResponse(content={"status": "success", "cover_letter": cover_letter, "quota": gate["quota"], "is_paid": gate["is_paid"]})

@app.get("/api/omni-linkedin-more")
async def api_omni_linkedin_more(
    request: Request,
    q: str = Query(""),
    skills: Optional[str] = Query(None),
    target_role: Optional[str] = Query(None),
    location: str = Query(""),
    offset: int = Query(0),
    limit: int = Query(8),
    user_id: Optional[str] = Query(None)
):
    """Load additional unofficial LinkedIn postings for the bottom external section."""
    if not get_platform_controls().get("show_linkedin_jobs", True):
        return JSONResponse(content={"status": "success", "external_jobs": [], "has_more": False, "next_offset": offset})
    from core.job_engine import query_linkedin_jobs
    user_logged_in = _is_request_authenticated(request, user_id or "")
    li_query = (target_role or "").strip()
    if not li_query and skills:
        li_query = " ".join([s.strip() for s in skills.split(",") if s.strip()][:2])
    if not li_query:
        li_query = (q or "").strip() or "Software Engineer"
    loc_list = [l.strip() for l in str(location or "").split(",") if l.strip() and l.strip().lower() not in ["all", "any", "worldwide"]]
    li_loc = loc_list[0] if loc_list else (_CF_COUNTRY_NAMES.get((request.headers.get("cf-ipcountry") or request.headers.get("x-country-code") or "").strip().upper(), "") or "United States")
    # Query LinkedIn guest pagination directly using start=offset
    pool = query_linkedin_jobs(li_query, location=li_loc, limit=limit, start=offset)
    if len(pool) < 3:
        fallback_q = (skills.split(",")[0].strip() if skills else "") or "Software Engineer"
        fb_pool = query_linkedin_jobs(fallback_q, location=(li_loc or "Remote"), limit=limit, start=offset)
        seen_u = {x.get("url") for x in pool}
        for fp in fb_pool:
            if fp.get("url") not in seen_u:
                pool.append(fp)
                seen_u.add(fp.get("url"))
    user_paid = is_user_paid(user_id) if (user_logged_in and user_id) else False
    external_jobs = []
    for lj in pool[:limit]:
        lj_copy = dict(lj)
        lj_copy["role"] = lj_copy.get("title") or "External Opening"
        lj_copy["portal_provider"] = "LinkedIn (Unofficial)"
        lj_copy["date_posted_str"] = lj_copy.get("posted_at") or "Recent"
        if not user_paid:
            lj_copy["is_locked"] = True
            lj_copy["is_auth_locked"] = not user_logged_in
            lbl = "Pro Members Only" if user_logged_in else "Sign up free to view"
            lj_copy["url"] = "#unlock-vip" if user_logged_in else "#signup-required"
            lj_copy["role"] = "Locked Role Opening"
            lj_copy["title"] = "Locked Role Opening"
            lj_copy["location"] = lbl
            lj_copy["skills"] = []
        else:
            lj_copy["is_locked"] = False
            lj_copy["is_auth_locked"] = False
        external_jobs.append(lj_copy)
    return JSONResponse(content={
        "status": "success",
        "external_jobs": external_jobs,
        "has_more": len(external_jobs) > 0,
        "next_offset": offset + len(external_jobs)
    })

@app.post("/api/find-founder-jobs")
async def find_founder_jobs(request: Request, payload: dict = Body(...)):
    profile = payload.get("profile")
    preferences = payload.get("preferences", {})
    if not profile:
        raise HTTPException(status_code=400, detail="Candidate profile is required.")

    if not acquire_search_slot():
        raise HTTPException(
            status_code=429, 
            detail="Platform is experiencing high query volume. Please try again in a few seconds."
        )

    try:
        user_id = str(payload.get("user_id", "") or "")
        user_logged_in = _is_request_authenticated(request, user_id)
        user_is_paid = is_user_paid(user_id) if (user_logged_in and user_id) else False
        founder_jobs = [dict(j) for j in fetch_hn_founder_jobs(profile, preferences)]
        apply_vip_latest_feed_lock(founder_jobs, user_is_paid=user_is_paid, user_is_logged_in=user_logged_in)
        return JSONResponse(content={"status": "success", "total": len(founder_jobs), "jobs": founder_jobs})
    finally:
        release_search_slot()

@app.post("/api/download-dossier")
async def download_dossier(request: Request, payload: dict = Body(...)):
    profile = payload.get("profile", {})
    jobs = payload.get("jobs", [])
    doc_format = payload.get("format", "pdf").lower()
    user_id = payload.get("user_id")

    if not jobs:
        raise HTTPException(status_code=400, detail="No jobs to export.")

    ctrl = get_platform_controls()
    user_logged_in, user_paid, _ = _resolve_ai_caller(request, str(user_id or ""))
    if not ctrl.get("pro_paywall_enabled", True) or not ctrl.get("export_pro_only", True):
        if user_logged_in:
            user_paid = True
    if not user_logged_in:
        raise HTTPException(status_code=401, detail="Please sign up and upgrade to Pro to export job links.")
    if not user_paid:
        raise HTTPException(status_code=403, detail="CSV Sheet, Word (.docx), and PDF exports are available exclusively on Almond Jobs Pro.")

    jobs = apply_vip_latest_feed_lock([dict(x) for x in jobs], user_is_paid=True, user_is_logged_in=True)
    cand_slug = re.sub(r"[^A-Za-z0-9_-]", "_", str(profile.get("name") or "Candidate")).strip("_")[:60] or "Candidate" 
    
    if doc_format == "docx":
        out_name = f"{cand_slug}_Almond_Job_Dossier.docx"
        out_path = os.path.join(UPLOAD_DIR, out_name)
        export_to_docx(profile, jobs, out_path, is_paid=user_paid)
        return FileResponse(out_path, filename=out_name, media_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document")

    elif doc_format == "csv":
        out_name = f"{cand_slug}_Almond_Job_Tracker.csv"
        out_path = os.path.join(UPLOAD_DIR, out_name)
        export_to_csv(jobs, out_path, is_paid=user_paid)
        return FileResponse(out_path, filename=out_name, media_type="text/csv")

    else: # default pdf
        out_name = f"{cand_slug}_Almond_Job_Dossier.pdf"
        out_path = os.path.join(UPLOAD_DIR, out_name)
        try:
            await export_to_pdf_async(profile, jobs, out_path, is_paid=user_paid)
        except Exception as pdf_err:
            print(f"[DOWNLOAD_DOSSIER] Playwright async failed ({pdf_err}), falling back to pure-Python PDF.")
            _export_pdf_pure_python(profile, jobs, out_path, is_paid=user_paid)

        return FileResponse(out_path, filename=out_name, media_type="application/pdf")

@app.get("/api/curated-feeds")
async def get_curated_feeds(
    request: Request,
    feed_type: str = Query("internships"),
    query: str = Query(""),
    category: str = Query("All"),
    location: str = Query("all"),
    time_filter: str = Query("all"),
    sort_by: str = Query("latest"),
    limit: int = Query(25),
    offset: int = Query(0),
    user_id: Optional[str] = Query(None)
):
    """Retrieve filtered, high-freshness direct corporate feeds (Internships, Entry-Level, AI/ML Specialist)."""
    user_logged_in = _is_request_authenticated(request, user_id or "")
    user_paid = is_user_paid(user_id) if (user_logged_in and user_id) else False
    res = query_curated_feed(
        feed_type=feed_type,
        query=query,
        category=category,
        location=location,
        time_filter=time_filter,
        sort_by=sort_by,
        limit=min(limit, 100),
        offset=offset,
        user_is_paid=user_paid,
        user_is_logged_in=user_logged_in
    )
    return JSONResponse(content={"status": "success", "result": res})

@app.post("/api/export-tech-dossier")
async def export_tech_dossier(payload: dict = Body(...)):
    """Generate and return a clean, single-page Silicon Valley technical dossier PDF."""
    profile = payload.get("profile", {})
    if not profile:
        raise HTTPException(status_code=400, detail="Candidate profile is required.")

    cand_slug = re.sub(r"[^A-Za-z0-9_-]", "_", str(profile.get("name") or "Candidate")).strip("_")[:60] or "Candidate" 
    out_name = f"{cand_slug}_1Page_Tech_Dossier.pdf"
    out_path = os.path.join(UPLOAD_DIR, out_name)
    try:
        await export_tech_dossier_pdf_async(profile, out_path)
    except Exception as e:
        print(f"[EXPORT_TECH_DOSSIER] Playwright async failed ({e}), using pure-Python fallback.")
        _export_tech_dossier_pure_python(profile, out_path)

    return FileResponse(out_path, filename=out_name, media_type="application/pdf")

if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="127.0.0.1", port=8000)
