import json
import time
import threading
from typing import Any, Dict, List, Optional

from core.auth_db import (
    get_db,
    _get_system_store,
    _update_system_store,
    is_dummy_email,
    SYSTEM_STORE_EMAIL,
    grant_vip_to_email,
    revoke_vip_from_email,
    delete_user_account,
    get_dynamic_pricing,
    get_recovery_offer,
    is_test_payment_record,
)

# ============================================================================
# In-memory 60s TTL Analytics Cache (invalidated on admin write/control actions)
# ============================================================================
_CRM_CACHE: Dict[str, Dict[str, Any]] = {}
_CRM_CACHE_LOCK = threading.Lock()
CRM_CACHE_TTL_SEC = 60.0

DEFAULT_PLATFORM_CONTROLS: Dict[str, Any] = {
    "pro_paywall_enabled": True,
    "export_pro_only": True,
    "show_linkedin_jobs": True,
    "free_tier_ai_limit": 10,
    "free_tier_resume_limit": 5,
    "enforce_resume_limit": False,
    "ai_pitch_enabled": True,
    "cover_letter_enabled": True,
    "banner_enabled": False,
    "banner_text": "",
    "banner_type": "promo",
    "banner_cta_text": "Explore Pro",
    "banner_cta_url": "/jobs",
    "maintenance_mode": False,
    "upsell_mode": "standard",
    "enabled_feeds": {"corporate_live": True, "internships": True, "entrylevel": True, "aiml": True},
    "max_job_age_days": 90,
    "trending_roles": ["Software Engineer", "Product Manager", "Data Scientist", "Financial Analyst", "UI/UX Designer"],
    "role_aliases": {},
}


def invalidate_crm_cache():
    with _CRM_CACHE_LOCK:
        _CRM_CACHE.clear()


def _cache_get(key: str):
    now = time.time()
    with _CRM_CACHE_LOCK:
        entry = _CRM_CACHE.get(key)
        if entry and (now - entry["ts"]) < CRM_CACHE_TTL_SEC:
            return entry["data"]
    return None


def _cache_set(key: str, data: Any):
    with _CRM_CACHE_LOCK:
        _CRM_CACHE[key] = {"ts": time.time(), "data": data}
    return data


# ============================================================================
# Immutable Admin Audit Log
# ============================================================================

def log_admin_audit(action: str, target: str = "", detail: str = "", actor: str = "admin", actor_ip: str = "") -> None:
    try:
        with get_db() as conn:
            cursor = conn.cursor()
            cursor.execute(
                """
                INSERT INTO audit_log (created_at, actor, actor_ip, action, target, detail)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (time.time(), (actor or "admin")[:80], (actor_ip or "")[:80], (action or "")[:80], (target or "")[:180], (detail or "")[:500]),
            )
            conn.commit()
    except Exception as e:
        print(f"[AUDIT_LOG] Write note: {e}")


def get_audit_log(limit: int = 100, offset: int = 0, action_filter: str = "") -> Dict[str, Any]:
    safe_limit = max(1, min(200, int(limit or 100)))
    safe_offset = max(0, int(offset or 0))
    af = (action_filter or "").strip()
    try:
        with get_db() as conn:
            cursor = conn.cursor()
            if af:
                cursor.execute("SELECT COUNT(*) FROM audit_log WHERE action LIKE ?;", (f"%{af}%",))
                total = int(cursor.fetchone()[0] or 0)
                cursor.execute(
                    """
                    SELECT id, created_at, actor, actor_ip, action, target, detail
                    FROM audit_log
                    WHERE action LIKE ?
                    ORDER BY created_at DESC
                    LIMIT ? OFFSET ?;
                    """,
                    (f"%{af}%", safe_limit, safe_offset),
                )
            else:
                cursor.execute("SELECT COUNT(*) FROM audit_log;")
                total = int(cursor.fetchone()[0] or 0)
                cursor.execute(
                    """
                    SELECT id, created_at, actor, actor_ip, action, target, detail
                    FROM audit_log
                    ORDER BY created_at DESC
                    LIMIT ? OFFSET ?;
                    """,
                    (safe_limit, safe_offset),
                )
            items = []
            for r in cursor.fetchall():
                ts = float(r["created_at"] or 0)
                items.append({
                    "id": r["id"],
                    "created_at": ts,
                    "created_at_str": time.strftime("%Y-%m-%d %H:%M:%S", time.localtime(ts)) if ts else "",
                    "actor": r["actor"] or "admin",
                    "actor_ip": r["actor_ip"] or "",
                    "action": r["action"] or "",
                    "target": r["target"] or "",
                    "detail": r["detail"] or "",
                })
        return {"total": total, "items": items}
    except Exception as e:
        print(f"[AUDIT_LOG] Read error: {e}")
        return {"total": 0, "items": []}


# ============================================================================
# Runtime Platform Controls (Paywall, Banner, Maintenance, Feature Flags)
# ============================================================================

def get_platform_controls() -> Dict[str, Any]:
    cached = _cache_get("platform_controls")
    if cached is not None:
        return dict(cached)
    merged = dict(DEFAULT_PLATFORM_CONTROLS)
    raw = ""
    try:
        with get_db() as conn:
            cursor = conn.cursor()
            cursor.execute("SELECT value FROM kv_settings WHERE key = 'platform_controls' LIMIT 1;")
            row = cursor.fetchone()
            if row and row["value"]:
                raw = row["value"]
    except Exception:
        pass
    if raw:
        try:
            parsed = json.loads(raw)
            if isinstance(parsed, dict):
                merged.update(parsed)
        except Exception:
            pass
    else:
        cloud_ctrl = _get_system_store().get("platform_controls")
        if isinstance(cloud_ctrl, dict):
            merged.update(cloud_ctrl)
    _cache_set("platform_controls", merged)
    return dict(merged)


def update_platform_controls(updates: Dict[str, Any], actor_ip: str = "") -> Dict[str, Any]:
    current = get_platform_controls()
    if "pro_paywall_enabled" in updates:
        current["pro_paywall_enabled"] = bool(updates["pro_paywall_enabled"])
    if "enforce_resume_limit" in updates:
        current["enforce_resume_limit"] = bool(updates["enforce_resume_limit"])
    if "ai_pitch_enabled" in updates:
        current["ai_pitch_enabled"] = bool(updates["ai_pitch_enabled"])
    if "cover_letter_enabled" in updates:
        current["cover_letter_enabled"] = bool(updates["cover_letter_enabled"])
    if "banner_enabled" in updates:
        current["banner_enabled"] = bool(updates["banner_enabled"])
    if "maintenance_mode" in updates:
        current["maintenance_mode"] = bool(updates["maintenance_mode"])
    if "free_tier_ai_limit" in updates:
        try:
            current["free_tier_ai_limit"] = max(0, min(500, int(updates["free_tier_ai_limit"])))
        except (TypeError, ValueError):
            pass
    if "free_tier_resume_limit" in updates:
        try:
            current["free_tier_resume_limit"] = max(0, min(500, int(updates["free_tier_resume_limit"])))
        except (TypeError, ValueError):
            pass
    if "banner_text" in updates:
        current["banner_text"] = str(updates["banner_text"] or "").strip()[:240]
    if "banner_type" in updates and str(updates["banner_type"]) in ("promo", "info", "warning"):
        current["banner_type"] = str(updates["banner_type"])
    if "banner_cta_text" in updates:
        current["banner_cta_text"] = str(updates["banner_cta_text"] or "").strip()[:40]
    if "banner_cta_url" in updates:
        url_val = str(updates["banner_cta_url"] or "").strip()[:200]
        if url_val.startswith("/") or url_val.startswith("https://") or url_val == "":
            current["banner_cta_url"] = url_val
    if "upsell_mode" in updates and str(updates["upsell_mode"]) in ("standard", "aggressive", "minimal"):
        current["upsell_mode"] = str(updates["upsell_mode"])
    if "export_pro_only" in updates:
        current["export_pro_only"] = bool(updates["export_pro_only"])
    if "show_linkedin_jobs" in updates:
        current["show_linkedin_jobs"] = bool(updates["show_linkedin_jobs"])
    if "max_job_age_days" in updates:
        try:
            current["max_job_age_days"] = max(1, min(365, int(updates["max_job_age_days"])))
        except (TypeError, ValueError):
            pass
    if "enabled_feeds" in updates and isinstance(updates["enabled_feeds"], dict):
        ef = dict(current.get("enabled_feeds") or {})
        for fk in ("corporate_live", "internships", "entrylevel", "aiml"):
            if fk in updates["enabled_feeds"]:
                ef[fk] = bool(updates["enabled_feeds"][fk])
        current["enabled_feeds"] = ef
    if "trending_roles" in updates and isinstance(updates["trending_roles"], list):
        clean_tr = []
        for item in updates["trending_roles"]:
            val = str(item or "").strip()[:60]
            if val and val not in clean_tr:
                clean_tr.append(val)
        current["trending_roles"] = clean_tr[:15]
    if "role_aliases" in updates and isinstance(updates["role_aliases"], dict):
        clean_al = {}
        for k, v in updates["role_aliases"].items():
            ks = str(k or "").strip().lower()[:60]
            vs = str(v or "").strip()[:80]
            if ks and vs:
                clean_al[ks] = vs
        current["role_aliases"] = clean_al

    serialized = json.dumps(current)
    try:
        with get_db() as conn:
            cursor = conn.cursor()
            cursor.execute(
                "INSERT INTO kv_settings (key, value) VALUES ('platform_controls', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value;",
                (serialized,),
            )
            conn.commit()
    except Exception as e:
        return {"status": "error", "message": str(e)}

    _update_system_store({"platform_controls": current})
    try:
        from core.curated_feeds import invalidate_feed_ecu_cache
        invalidate_feed_ecu_cache()
    except Exception:
        pass
    invalidate_crm_cache()
    log_admin_audit("controls_update", "platform_controls", serialized[:400], actor_ip=actor_ip)
    return {"status": "success", "controls": current}


# ============================================================================
# Anonymous-to-User Attribution Stitching & Live CRM Candidate Summary
# ============================================================================

def _safe_json_list(raw: str) -> List[Any]:
    if not raw:
        return []
    try:
        val = json.loads(raw)
        return val if isinstance(val, list) else []
    except Exception:
        return []


def _normalize_city_country(raw_loc: str, timezone_hint: str = "") -> tuple:
    """Return (city, country, location_source)."""
    txt = (raw_loc or "").strip()
    if txt and txt.lower() not in ("all", "any", "worldwide", "unknown"):
        parts = [p.strip() for p in txt.split(",") if p.strip()]
        if len(parts) >= 2:
            return parts[0][:80], parts[-1][:80], "self_reported"
        return txt[:80], txt[:80], "self_reported"
    tz = (timezone_hint or "").strip()
    if "/" in tz:
        city = tz.split("/")[-1].replace("_", " ").strip()[:80]
        reg = tz.split("/")[0].strip()
        country_map = {"Asia": "India / APAC", "America": "Americas", "Europe": "Europe", "Australia": "Australia"}
        if tz == "Asia/Kolkata" or tz == "Asia/Calcutta":
            return "India (IST)", "India", "timezone"
        return city, country_map.get(reg, reg), "timezone"
    return "", "", "unknown"


def _compute_lead_stage(is_paid: bool, manual_stage: str, search_count: int, resume_uploaded: int,
                        paywall_seen: int, checkout_starts: int, checkout_abandons: int) -> str:
    if manual_stage in ("Cold", "Warm", "Hot", "Paid", "Churned"):
        return manual_stage
    if is_paid:
        return "Paid"
    if checkout_abandons > 0:
        return "Churned"
    if (resume_uploaded and (paywall_seen > 0 or checkout_starts > 0)) or search_count >= 3 or checkout_starts > 0:
        return "Hot"
    if search_count >= 1 or resume_uploaded or paywall_seen > 0:
        return "Warm"
    return "Cold"


def stitch_anon_to_user(anon_id: str, user_id: str, email: str = "", full_name: str = "") -> None:
    """Stitch historical anonymous funnel_events & site_traffic to a newly signed-in/signed-up account."""
    clean_anon = (anon_id or "").strip()[:80]
    clean_email = (email or "").strip().lower()[:160]
    clean_name = (full_name or "").strip()[:120]
    clean_uid = (user_id or "").strip()[:80]
    if not clean_email:
        return
    try:
        with get_db() as conn:
            cursor = conn.cursor()
            if clean_anon:
                cursor.execute(
                    """
                    UPDATE funnel_events
                    SET user_email = ?, user_name = CASE WHEN COALESCE(user_name, '') = '' THEN ? ELSE user_name END
                    WHERE anon_id = ? AND COALESCE(user_email, '') = '';
                    """,
                    (clean_email, clean_name, clean_anon),
                )
                cursor.execute(
                    """
                    UPDATE site_traffic
                    SET user_email = ?, user_name = CASE WHEN COALESCE(user_name, '') = '' THEN ? ELSE user_name END
                    WHERE anon_id = ? AND COALESCE(user_email, '') = '';
                    """,
                    (clean_email, clean_name, clean_anon),
                )
                conn.commit()
    except Exception as e:
        print(f"[CRM_STITCH] Note: {e}")
    if clean_uid:
        try:
            refresh_candidate_summary_for_user(clean_uid, clean_email, extra_anon_id=clean_anon)
        except Exception:
            pass


def touch_candidate_summary_event(
    event_name: str,
    anon_id: str = "",
    user_email: str = "",
    user_name: str = "",
    utm_source: str = "",
    utm_campaign: str = "",
    utm_adset: str = "",
    props: Optional[Dict[str, Any]] = None,
    amount_inr: float = 0.0,
    ts: Optional[float] = None,
) -> None:
    """Incrementally enrich candidate_summary when an email-bound or stitched event arrives."""
    clean_email = (user_email or "").strip().lower()
    if not clean_email or is_dummy_email(clean_email):
        return
    now = float(ts or time.time())
    p = props if isinstance(props, dict) else {}
    try:
        with get_db() as conn:
            cursor = conn.cursor()
            cursor.execute("SELECT id, full_name, is_paid, paid_until, created_at FROM users WHERE LOWER(email) = ? LIMIT 1;", (clean_email,))
            u_row = cursor.fetchone()
            if not u_row:
                return
            uid = u_row["id"]
            is_paid = bool(u_row["is_paid"]) and ((u_row["paid_until"] or 0) == 0 or (u_row["paid_until"] or 0) > now)

            cursor.execute("SELECT * FROM candidate_summary WHERE user_id = ? LIMIT 1;", (uid,))
            s_row = cursor.fetchone()
            anon_ids = _safe_json_list(s_row["anon_ids_json"] if s_row else "")
            if anon_id and anon_id not in anon_ids:
                anon_ids = (anon_ids + [anon_id])[-10:]

            roles = _safe_json_list(s_row["top_searched_roles_json"] if s_row else "")
            pref_locs = _safe_json_list(s_row["preferred_locations_json"] if s_row else "")
            skills = _safe_json_list(s_row["resume_skills_json"] if s_row else "")
            tags = _safe_json_list(s_row["admin_tags_json"] if s_row else "")

            city = (s_row["location_city"] if s_row else "") or ""
            country = (s_row["location_country"] if s_row else "") or ""
            loc_src = (s_row["location_source"] if s_row else "unknown") or "unknown"
            pref_exp = (s_row["preferred_exp"] if s_row else "") or ""
            pref_lpa = float((s_row["preferred_lpa"] if s_row else 0) or 0)
            work_mode = (s_row["work_mode"] if s_row else "") or ""
            resume_uploaded = int((s_row["resume_uploaded"] if s_row else 0) or 0)
            resume_file = (s_row["resume_file_name"] if s_row else "") or ""
            search_cnt = int((s_row["search_count"] if s_row else 0) or 0)
            job_click_cnt = int((s_row["job_click_count"] if s_row else 0) or 0)
            apply_click_cnt = int((s_row["apply_click_count"] if s_row else 0) or 0)
            ai_cnt = int((s_row["ai_tool_count"] if s_row else 0) or 0)
            paywall_cnt = int((s_row["paywall_seen_count"] if s_row else 0) or 0)
            checkout_cnt = int((s_row["checkout_start_count"] if s_row else 0) or 0)
            abandon_cnt = int((s_row["checkout_abandon_count"] if s_row else 0) or 0)
            spent_inr = float((s_row["total_spent_inr"] if s_row else 0) or 0)
            payment_stage = (s_row["payment_stage"] if s_row else "none") or "none"
            manual_stage = (s_row["manual_lead_stage"] if s_row else "") or ""
            notes = (s_row["admin_notes"] if s_row else "") or ""
            first_seen = float((s_row["first_seen"] if s_row else 0) or u_row["created_at"] or now)
            u_src = (s_row["utm_source"] if s_row else "") or utm_source or ""
            u_camp = (s_row["utm_campaign"] if s_row else "") or utm_campaign or ""
            u_adset = (s_row["utm_adset"] if s_row else "") or utm_adset or ""

            role_val = str(p.get("query") or p.get("target_role") or p.get("role") or "").strip()[:80]
            if event_name == "search_query":
                search_cnt += 1
                if role_val:
                    roles = [role_val] + [r for r in roles if r.lower() != role_val.lower()]
                    roles = roles[:8]
            elif event_name == "job_card_click":
                job_click_cnt += 1
            elif event_name in ("job_apply_click", "sample_link_click"):
                apply_click_cnt += 1
            elif event_name == "feature_click":
                ai_cnt += 1
            elif event_name in ("resume_upload", "resume_upload_success"):
                resume_uploaded = 1
                if p.get("file_name") or p.get("name"):
                    resume_file = str(p.get("file_name") or p.get("name"))[:120]
                if isinstance(p.get("skills"), list):
                    for sk in p["skills"][:15]:
                        s_clean = str(sk or "").strip()[:40]
                        if s_clean and s_clean not in skills:
                            skills.append(s_clean)
                    skills = skills[:20]
            elif event_name in ("paywall_seen", "vip_modal_open"):
                paywall_cnt += 1
                if payment_stage == "none":
                    payment_stage = "paywall_seen"
            elif event_name == "checkout_start":
                checkout_cnt += 1
                if payment_stage in ("none", "paywall_seen"):
                    payment_stage = "checkout_started"
            elif event_name in ("checkout_abandon", "vip_modal_close"):
                abandon_cnt += 1
                if payment_stage not in ("paid",):
                    payment_stage = "abandoned"
            elif event_name == "purchase":
                payment_stage = "paid"
                spent_inr += float(amount_inr or 0.0)
                is_paid = True

            # Capture preference / location metadata from quiz/search/onboarding events
            loc_raw = str(p.get("location") or "").strip()
            tz_hint = str(p.get("city_hint") or "").strip()
            if loc_raw or (not city and tz_hint):
                c_new, co_new, src_new = _normalize_city_country(loc_raw, tz_hint)
                if c_new and (src_new == "self_reported" or not city or loc_src == "unknown"):
                    city, country, loc_src = c_new, co_new, src_new
                if loc_raw and loc_raw.lower() not in ("all", "any", "worldwide"):
                    pref_locs = [loc_raw[:60]] + [x for x in pref_locs if x.lower() != loc_raw.lower()]
                    pref_locs = pref_locs[:6]
            if p.get("exp") is not None or p.get("experience_years") is not None:
                pref_exp = str(p.get("exp") or p.get("experience_years") or "")[:30]
            if p.get("min_lpa") is not None:
                try:
                    pref_lpa = float(p.get("min_lpa") or 0)
                except (TypeError, ValueError):
                    pass
            if p.get("work_mode"):
                work_mode = str(p.get("work_mode"))[:30]
            if p.get("step_name") in ("q_role", "q_location") and p.get("answer"):
                ans = str(p.get("answer") or "").strip()[:80]
                if p.get("step_name") == "q_role" and ans:
                    roles = [ans] + [r for r in roles if r.lower() != ans.lower()]
                    roles = roles[:8]
                elif p.get("step_name") == "q_location" and ans:
                    city, country, loc_src = _normalize_city_country(ans, "")

            if payment_stage != "paid" and is_paid:
                payment_stage = "paid"

            lead_stage = _compute_lead_stage(
                is_paid=is_paid,
                manual_stage=manual_stage,
                search_count=search_cnt,
                resume_uploaded=resume_uploaded,
                paywall_seen=paywall_cnt,
                checkout_starts=checkout_cnt,
                checkout_abandons=abandon_cnt,
            )

            cursor.execute(
                """
                INSERT INTO candidate_summary (
                    user_id, email, full_name, anon_ids_json, location_city, location_country, location_source,
                    top_searched_roles_json, preferred_locations_json, preferred_exp, preferred_lpa, work_mode,
                    resume_skills_json, resume_uploaded, resume_file_name,
                    search_count, job_click_count, apply_click_count, ai_tool_count,
                    payment_stage, paywall_seen_count, checkout_start_count, checkout_abandon_count, total_spent_inr,
                    lead_stage, manual_lead_stage, admin_notes, admin_tags_json,
                    first_seen, last_seen, utm_source, utm_campaign, utm_adset, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(user_id) DO UPDATE SET
                    email = excluded.email,
                    full_name = excluded.full_name,
                    anon_ids_json = excluded.anon_ids_json,
                    location_city = excluded.location_city,
                    location_country = excluded.location_country,
                    location_source = excluded.location_source,
                    top_searched_roles_json = excluded.top_searched_roles_json,
                    preferred_locations_json = excluded.preferred_locations_json,
                    preferred_exp = excluded.preferred_exp,
                    preferred_lpa = excluded.preferred_lpa,
                    work_mode = excluded.work_mode,
                    resume_skills_json = excluded.resume_skills_json,
                    resume_uploaded = excluded.resume_uploaded,
                    resume_file_name = excluded.resume_file_name,
                    search_count = excluded.search_count,
                    job_click_count = excluded.job_click_count,
                    apply_click_count = excluded.apply_click_count,
                    ai_tool_count = excluded.ai_tool_count,
                    payment_stage = excluded.payment_stage,
                    paywall_seen_count = excluded.paywall_seen_count,
                    checkout_start_count = excluded.checkout_start_count,
                    checkout_abandon_count = excluded.checkout_abandon_count,
                    total_spent_inr = excluded.total_spent_inr,
                    lead_stage = excluded.lead_stage,
                    first_seen = excluded.first_seen,
                    last_seen = excluded.last_seen,
                    utm_source = excluded.utm_source,
                    utm_campaign = excluded.utm_campaign,
                    utm_adset = excluded.utm_adset,
                    updated_at = excluded.updated_at;
                """,
                (
                    uid, clean_email, u_row["full_name"] or user_name or "",
                    json.dumps(anon_ids), city, country, loc_src,
                    json.dumps(roles), json.dumps(pref_locs), pref_exp, pref_lpa, work_mode,
                    json.dumps(skills), resume_uploaded, resume_file,
                    search_cnt, job_click_cnt, apply_click_cnt, ai_cnt,
                    payment_stage, paywall_cnt, checkout_cnt, abandon_cnt, spent_inr,
                    lead_stage, manual_stage, notes, json.dumps(tags),
                    first_seen, max(now, float((s_row["last_seen"] if s_row else 0) or 0)),
                    u_src, u_camp, u_adset, now,
                ),
            )
            conn.commit()
    except Exception as e:
        print(f"[CRM_SUMMARY] touch note: {e}")


def refresh_candidate_summary_for_user(user_id: str, email: str = "", extra_anon_id: str = "") -> None:
    """Recompute full candidate_summary row from users, funnel_events, site_traffic, payments, and quotas."""
    now = time.time()
    try:
        with get_db() as conn:
            cursor = conn.cursor()
            if user_id:
                cursor.execute("SELECT id, email, full_name, is_paid, plan, paid_until, created_at, COALESCE(location, '') as profile_location FROM users WHERE id = ? LIMIT 1;", (user_id,))
            else:
                cursor.execute("SELECT id, email, full_name, is_paid, plan, paid_until, created_at, COALESCE(location, '') as profile_location FROM users WHERE LOWER(email) = ? LIMIT 1;", ((email or "").strip().lower(),))
            u_row = cursor.fetchone()
            if not u_row:
                return
            uid = u_row["id"]
            em = (u_row["email"] or email or "").strip().lower()
            if not em or em == SYSTEM_STORE_EMAIL:
                return
            is_paid = bool(u_row["is_paid"]) and ((u_row["paid_until"] or 0) == 0 or (u_row["paid_until"] or 0) > now)

            cursor.execute("SELECT manual_lead_stage, admin_notes, admin_tags_json FROM candidate_summary WHERE user_id = ?;", (uid,))
            existing = cursor.fetchone()
            manual_stage = existing["manual_lead_stage"] if existing else ""
            notes = existing["admin_notes"] if existing else ""
            tags_json = existing["admin_tags_json"] if existing else "[]"

            # GeoIP & traffic info
            cursor.execute(
                """
                SELECT location, anon_id, utm_source, utm_campaign, utm_adset, timestamp
                FROM site_traffic
                WHERE (LOWER(user_email) = ? OR (anon_id != '' AND anon_id = ?)) AND COALESCE(is_admin, 0) = 0
                ORDER BY timestamp DESC LIMIT 50;
                """,
                (em, extra_anon_id or ""),
            )
            t_rows = cursor.fetchall()

            city, country, loc_src = "", "", "unknown"
            prof_loc = (u_row["profile_location"] or "").strip()
            if prof_loc:
                if "," in prof_loc:
                    pparts = [x.strip() for x in prof_loc.split(",") if x.strip()]
                    city, country, loc_src = pparts[0][:80], pparts[-1][:80], "profile_self_reported"
                else:
                    city, country, loc_src = prof_loc[:80], "", "profile_self_reported"
            anon_ids: List[str] = [extra_anon_id] if extra_anon_id else []
            utm_src, utm_camp, utm_adset = "", "", ""
            first_seen = float(u_row["created_at"] or now)
            last_seen = first_seen

            for tr in t_rows:
                ts_val = float(tr["timestamp"] or 0)
                if ts_val:
                    first_seen = min(first_seen, ts_val)
                    last_seen = max(last_seen, ts_val)
                if tr["anon_id"] and tr["anon_id"] not in anon_ids:
                    anon_ids.append(tr["anon_id"])
                if not utm_src and tr["utm_source"]:
                    utm_src = tr["utm_source"]
                if not utm_camp and tr["utm_campaign"]:
                    utm_camp = tr["utm_campaign"]
                if not utm_adset and tr["utm_adset"]:
                    utm_adset = tr["utm_adset"]
                if not city and tr["location"] and "," in tr["location"]:
                    parts = [x.strip() for x in tr["location"].split(",") if x.strip()]
                    city, country, loc_src = parts[0][:80], parts[-1][:80], "geoip"

            # Events
            cursor.execute(
                """
                SELECT event_name, anon_id, utm_source, utm_campaign, utm_adset, amount_inr, meta_json, event_props, timestamp
                FROM funnel_events
                WHERE (LOWER(user_email) = ? OR (anon_id != '' AND anon_id = ?)) AND COALESCE(is_admin, 0) = 0
                ORDER BY timestamp ASC LIMIT 500;
                """,
                (em, extra_anon_id or ""),
            )
            ev_rows = cursor.fetchall()
            roles: List[str] = []
            pref_locs: List[str] = []
            skills: List[str] = []
            pref_exp, pref_lpa, work_mode = "", 0.0, ""
            resume_uploaded, resume_file = 0, ""
            search_cnt = job_click_cnt = apply_click_cnt = ai_cnt = 0
            paywall_cnt = checkout_cnt = abandon_cnt = 0
            payment_stage = "paid" if is_paid else "none"

            for er in ev_rows:
                ev = er["event_name"]
                ts_val = float(er["timestamp"] or 0)
                if ts_val:
                    first_seen = min(first_seen, ts_val)
                    last_seen = max(last_seen, ts_val)
                if er["anon_id"] and er["anon_id"] not in anon_ids:
                    anon_ids.append(er["anon_id"])
                if not utm_src and er["utm_source"]:
                    utm_src = er["utm_source"]
                if not utm_camp and er["utm_campaign"]:
                    utm_camp = er["utm_campaign"]
                if not utm_adset and er["utm_adset"]:
                    utm_adset = er["utm_adset"]

                props = {}
                for raw_j in (er["event_props"], er["meta_json"]):
                    if raw_j:
                        try:
                            parsed = json.loads(raw_j)
                            if isinstance(parsed, dict):
                                props.update(parsed)
                        except Exception:
                            pass

                if ev == "search_query":
                    search_cnt += 1
                    q_txt = str(props.get("query") or props.get("target_role") or "").strip()[:80]
                    if q_txt:
                        roles = [q_txt] + [r for r in roles if r.lower() != q_txt.lower()]
                elif ev == "job_card_click":
                    job_click_cnt += 1
                elif ev in ("job_apply_click", "sample_link_click"):
                    apply_click_cnt += 1
                elif ev == "feature_click":
                    ai_cnt += 1
                elif ev in ("resume_upload", "resume_upload_success"):
                    resume_uploaded = 1
                    if props.get("file_name") or props.get("name"):
                        resume_file = str(props.get("file_name") or props.get("name"))[:120]
                    if isinstance(props.get("skills"), list):
                        for sk in props["skills"][:15]:
                            s_c = str(sk or "").strip()[:40]
                            if s_c and s_c not in skills:
                                skills.append(s_c)
                elif ev in ("paywall_seen", "vip_modal_open"):
                    paywall_cnt += 1
                    if payment_stage == "none":
                        payment_stage = "paywall_seen"
                elif ev == "checkout_start":
                    checkout_cnt += 1
                    if payment_stage in ("none", "paywall_seen"):
                        payment_stage = "checkout_started"
                elif ev in ("checkout_abandon", "vip_modal_close"):
                    abandon_cnt += 1
                    if payment_stage != "paid":
                        payment_stage = "abandoned"
                elif ev == "purchase":
                    payment_stage = "paid"

                loc_raw = str(props.get("location") or "").strip()
                tz_hint = str(props.get("city_hint") or "").strip()
                if loc_raw and loc_raw.lower() not in ("all", "any", "worldwide"):
                    c_n, co_n, s_n = _normalize_city_country(loc_raw, tz_hint)
                    if c_n:
                        city, country, loc_src = c_n, co_n, s_n
                    pref_locs = [loc_raw[:60]] + [x for x in pref_locs if x.lower() != loc_raw.lower()]
                elif not city and tz_hint:
                    c_n, co_n, s_n = _normalize_city_country("", tz_hint)
                    if c_n:
                        city, country, loc_src = c_n, co_n, s_n
                if props.get("exp") is not None:
                    pref_exp = str(props.get("exp"))[:30]
                if props.get("min_lpa") is not None:
                    try:
                        pref_lpa = float(props.get("min_lpa") or 0)
                    except (TypeError, ValueError):
                        pass
                if props.get("work_mode"):
                    work_mode = str(props.get("work_mode"))[:30]

            cursor.execute(
                "SELECT payment_id, order_id, user_id, supporter_name, amount_inr FROM payments WHERE (user_id = ? OR LOWER(payment_id) = ?) AND status = 'captured';",
                (uid, em),
            )
            spent_inr = 0.0
            for pr in cursor.fetchall():
                if not is_test_payment_record(pr["payment_id"] or "", pr["order_id"] or "", pr["user_id"] or "", em, pr["supporter_name"] or "", pr["amount_inr"] or 0):
                    spent_inr += float(pr["amount_inr"] or 0)

            lead_stage = _compute_lead_stage(
                is_paid=is_paid,
                manual_stage=manual_stage,
                search_count=search_cnt,
                resume_uploaded=resume_uploaded,
                paywall_seen=paywall_cnt,
                checkout_starts=checkout_cnt,
                checkout_abandons=abandon_cnt,
            )

            cursor.execute(
                """
                INSERT OR REPLACE INTO candidate_summary (
                    user_id, email, full_name, anon_ids_json, location_city, location_country, location_source,
                    top_searched_roles_json, preferred_locations_json, preferred_exp, preferred_lpa, work_mode,
                    resume_skills_json, resume_uploaded, resume_file_name,
                    search_count, job_click_count, apply_click_count, ai_tool_count,
                    payment_stage, paywall_seen_count, checkout_start_count, checkout_abandon_count, total_spent_inr,
                    lead_stage, manual_lead_stage, admin_notes, admin_tags_json,
                    first_seen, last_seen, utm_source, utm_campaign, utm_adset, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);
                """,
                (
                    uid, em, u_row["full_name"] or "",
                    json.dumps(anon_ids[:10]), city, country, loc_src,
                    json.dumps(roles[:8]), json.dumps(pref_locs[:6]), pref_exp, pref_lpa, work_mode,
                    json.dumps(skills[:20]), resume_uploaded, resume_file,
                    search_cnt, job_click_cnt, apply_click_cnt, ai_cnt,
                    payment_stage, paywall_cnt, checkout_cnt, abandon_cnt, spent_inr,
                    lead_stage, manual_stage, notes, tags_json,
                    first_seen, last_seen, utm_src, utm_camp, utm_adset, now,
                ),
            )
            conn.commit()
    except Exception as e:
        print(f"[CRM_REFRESH] user {user_id} error: {e}")


def refresh_all_candidate_summaries() -> int:
    """Backfill candidate_summary for any users missing or stale (>1h)."""
    synced = 0
    try:
        with get_db() as conn:
            cursor = conn.cursor()
            cursor.execute(
                """
                SELECT u.id, u.email
                FROM users u
                LEFT JOIN candidate_summary cs ON cs.user_id = u.id
                WHERE u.email != ? AND (cs.user_id IS NULL OR cs.updated_at < ?);
                """,
                (SYSTEM_STORE_EMAIL, time.time() - 3600),
            )
            rows = cursor.fetchall()
        for r in rows:
            refresh_candidate_summary_for_user(r["id"], r["email"])
            synced += 1
    except Exception as e:
        print(f"[CRM_BACKFILL] error: {e}")
    return synced


# ============================================================================
# Server-Side Aggregations for Charts, Funnel, Locations, Demand & CRM
# ============================================================================

def get_crm_overview(window_days: int = 30) -> Dict[str, Any]:
    cache_key = f"overview:{window_days}"
    cached = _cache_get(cache_key)
    if cached is not None:
        return cached

    refresh_all_candidate_summaries()
    now = time.time()
    cutoff = now - (max(1, int(window_days or 30)) * 86400)
    cutoff_24h = now - 86400

    with get_db() as conn:
        cursor = conn.cursor()
        # Real non-deleted, non-test users
        cursor.execute(
            """
            SELECT id, email, is_paid, paid_until, created_at, COALESCE(suspended, 0) as suspended, COALESCE(deleted_at, 0) as deleted_at
            FROM users WHERE email != ?;
            """,
            (SYSTEM_STORE_EMAIL,),
        )
        all_users = cursor.fetchall()
        genuine_users = [u for u in all_users if not is_dummy_email(u["email"] or "") and float(u["deleted_at"] or 0) == 0]
        test_user_count = sum(1 for u in all_users if is_dummy_email(u["email"] or ""))

        active_candidates = len(genuine_users)
        new_signups_24h = sum(1 for u in genuine_users if float(u["created_at"] or 0) >= cutoff_24h)
        paid_pro_members = sum(
            1 for u in genuine_users
            if int(u["is_paid"] or 0) == 1 and ((u["paid_until"] or 0) == 0 or float(u["paid_until"] or 0) > now)
        )
        free_members = max(0, active_candidates - paid_pro_members)

        # Traffic counts
        cursor.execute(
            """
            SELECT
                COUNT(CASE WHEN is_bot = 0 AND COALESCE(is_admin, 0) = 0 AND COALESCE(is_test, 0) = 0 THEN 1 END) as pageviews,
                COUNT(DISTINCT CASE WHEN is_bot = 0 AND COALESCE(is_admin, 0) = 0 AND COALESCE(is_test, 0) = 0 THEN COALESCE(NULLIF(anon_id, ''), visitor_hash) END) as visitors,
                COUNT(CASE WHEN COALESCE(is_admin, 0) = 1 THEN 1 END) as admin_hits,
                COUNT(CASE WHEN COALESCE(is_test, 0) = 1 THEN 1 END) as test_hits,
                COUNT(CASE WHEN is_bot = 1 THEN 1 END) as bot_hits
            FROM site_traffic
            WHERE timestamp >= ?;
            """,
            (cutoff,),
        )
        tr = cursor.fetchone()
        pageviews = int(tr["pageviews"] or 0)
        visitors = int(tr["visitors"] or 0)
        admin_excluded = int(tr["admin_hits"] or 0)
        test_excluded = int(tr["test_hits"] or 0) + test_user_count
        bot_blocked = int(tr["bot_hits"] or 0)

        # Funnel stage counts
        cursor.execute(
            """
            SELECT event_name,
                   COUNT(*) as total_cnt,
                   COUNT(DISTINCT COALESCE(NULLIF(user_email, ''), NULLIF(anon_id, ''), visitor_hash)) as uniq_cnt,
                   COALESCE(AVG(CASE WHEN event_name = 'session_exit' THEN json_extract(event_props, '$.dwell_time_seconds') END), 0) as avg_dwell
            FROM funnel_events
            WHERE COALESCE(is_admin, 0) = 0 AND COALESCE(is_test, 0) = 0 AND timestamp >= ?
            GROUP BY event_name;
            """,
            (cutoff,),
        )
        ev_map = {}
        avg_dwell = 0
        for r in cursor.fetchall():
            ev_map[r["event_name"]] = {"total": int(r["total_cnt"] or 0), "unique": int(r["uniq_cnt"] or 0)}
            if r["event_name"] == "session_exit" and r["avg_dwell"]:
                avg_dwell = round(float(r["avg_dwell"]))

        # Genuine Revenue Only (strictly excluding test & Admin-grant rows)
        cursor.execute(
            """
            SELECT p.payment_id, p.order_id, p.user_id, p.supporter_name, p.amount_inr, COALESCE(u.email, '') as uemail
            FROM payments p LEFT JOIN users u ON p.user_id = u.id
            WHERE p.status = 'captured' AND p.amount_inr > 0 AND p.created_at >= ?;
            """,
            (cutoff,),
        )
        revenue_inr = 0.0
        for pr in cursor.fetchall():
            if not is_test_payment_record(pr["payment_id"] or "", pr["order_id"] or "", pr["user_id"] or "", pr["uemail"] or "", pr["supporter_name"] or "", pr["amount_inr"] or 0):
                revenue_inr += float(pr["amount_inr"] or 0.0)
        revenue_inr = round(revenue_inr, 2)

        # Campaign attribution breakdown
        cursor.execute(
            """
            SELECT
                COALESCE(NULLIF(LOWER(utm_source), ''), 'organic_direct') as source,
                COALESCE(NULLIF(utm_campaign, ''), '(untagged)') as campaign,
                COALESCE(NULLIF(utm_adset, ''), '-') as adset,
                COUNT(DISTINCT CASE WHEN event_name IN ('pageview', 'search_query', 'onboarding_open') THEN COALESCE(NULLIF(anon_id, ''), visitor_hash) END) as visitors,
                COUNT(DISTINCT CASE WHEN event_name = 'search_query' THEN COALESCE(NULLIF(anon_id, ''), visitor_hash) END) as searches,
                COUNT(DISTINCT CASE WHEN event_name IN ('resume_upload', 'resume_upload_success') THEN COALESCE(NULLIF(user_email, ''), NULLIF(anon_id, ''), visitor_hash) END) as resumes,
                COUNT(DISTINCT CASE WHEN event_name = 'signup' THEN COALESCE(NULLIF(user_email, ''), NULLIF(anon_id, ''), visitor_hash) END) as signups,
                COUNT(DISTINCT CASE WHEN event_name = 'checkout_start' THEN COALESCE(NULLIF(user_email, ''), NULLIF(anon_id, ''), visitor_hash) END) as checkouts,
                COUNT(CASE WHEN event_name = 'purchase' THEN 1 END) as purchases,
                COALESCE(SUM(CASE WHEN event_name = 'purchase' THEN amount_inr ELSE 0 END), 0) as rev_inr
            FROM funnel_events
            WHERE COALESCE(is_admin, 0) = 0 AND COALESCE(is_test, 0) = 0 AND timestamp >= ?
            GROUP BY source, campaign, adset
            ORDER BY rev_inr DESC, searches DESC, signups DESC
            LIMIT 25;
            """,
            (cutoff,),
        )
        campaigns = [
            {
                "source": r["source"],
                "campaign": r["campaign"],
                "adset": r["adset"],
                "visitors": int(r["visitors"] or 0),
                "searches": int(r["searches"] or 0),
                "resumes": int(r["resumes"] or 0),
                "signups": int(r["signups"] or 0),
                "checkouts": int(r["checkouts"] or 0),
                "purchases": int(r["purchases"] or 0),
                "revenue_inr": round(float(r["rev_inr"] or 0.0), 2),
            }
            for r in cursor.fetchall()
        ]

    searches_total = ev_map.get("search_query", {}).get("total", 0)
    resumes_total = ev_map.get("resume_upload", {}).get("unique", 0) + ev_map.get("resume_upload_success", {}).get("unique", 0)
    signups_ev = max(ev_map.get("signup", {}).get("unique", 0), active_candidates)
    paywall_seen = ev_map.get("paywall_seen", {}).get("unique", 0) + ev_map.get("vip_modal_open", {}).get("unique", 0)
    checkout_attempts = ev_map.get("checkout_start", {}).get("unique", 0)
    checkout_abandons = ev_map.get("checkout_abandon", {}).get("unique", 0) + ev_map.get("vip_modal_close", {}).get("unique", 0)
    purchases_ev = max(ev_map.get("purchase", {}).get("total", 0), paid_pro_members)
    quiz_started = ev_map.get("onboarding_open", {}).get("unique", 0)
    quiz_completed = ev_map.get("onboarding_complete", {}).get("unique", 0)
    conv_rate = round((paid_pro_members / active_candidates) * 100, 1) if active_candidates > 0 else 0.0

    result = {
        "window_days": window_days,
        "kpis": {
            "active_candidates": active_candidates,
            "free_candidates": free_members,
            "new_signups_24h": new_signups_24h,
            "visitors": visitors,
            "pageviews": pageviews,
            "searches_total": searches_total,
            "resume_uploads": resumes_total,
            "checkout_attempts": checkout_attempts,
            "checkout_abandons": checkout_abandons,
            "paid_pro_members": paid_pro_members,
            "revenue_inr": revenue_inr,
            "revenue_usd": round(revenue_inr / 84.0, 2),
            "conversion_rate": conv_rate,
            "avg_dwell_sec": avg_dwell,
        },
        "exclusions": {
            "test_excluded": test_excluded,
            "admin_excluded": admin_excluded,
            "bot_blocked": bot_blocked,
        },
        "funnel_stages": [
            {"stage": "Visitors", "count": max(visitors, signups_ev)},
            {"stage": "Quiz Started", "count": quiz_started},
            {"stage": "Quiz Completed", "count": quiz_completed},
            {"stage": "Job Searches", "count": searches_total},
            {"stage": "Resume Uploaded", "count": resumes_total},
            {"stage": "Signed Up", "count": signups_ev},
            {"stage": "Paywall Seen", "count": paywall_seen},
            {"stage": "Checkout Started", "count": checkout_attempts},
            {"stage": "Paid Pro", "count": purchases_ev},
        ],
        "campaigns": campaigns,
    }
    return _cache_set(cache_key, result)


def get_crm_timeseries(days: int = 30) -> Dict[str, Any]:
    days = max(7, min(90, int(days or 30)))
    cache_key = f"timeseries:{days}"
    cached = _cache_get(cache_key)
    if cached is not None:
        return cached

    now = time.time()
    day_keys = [time.strftime("%Y-%m-%d", time.gmtime(now - i * 86400)) for i in range(days - 1, -1, -1)]
    buckets = {d: {"visits": 0, "searches": 0, "resumes": 0, "signups": 0, "checkouts": 0, "purchases": 0, "revenue_inr": 0.0} for d in day_keys}
    cutoff = now - days * 86400

    with get_db() as conn:
        cursor = conn.cursor()
        cursor.execute(
            """
            SELECT date, COUNT(DISTINCT COALESCE(NULLIF(anon_id, ''), visitor_hash)) as v
            FROM site_traffic
            WHERE is_bot = 0 AND COALESCE(is_admin, 0) = 0 AND COALESCE(is_test, 0) = 0 AND timestamp >= ?
            GROUP BY date;
            """,
            (cutoff,),
        )
        for r in cursor.fetchall():
            if r["date"] in buckets:
                buckets[r["date"]]["visits"] = int(r["v"] or 0)

        cursor.execute(
            """
            SELECT strftime('%Y-%m-%d', created_at, 'unixepoch') as d, email
            FROM users
            WHERE email != ? AND COALESCE(deleted_at, 0) = 0 AND created_at >= ?;
            """,
            (SYSTEM_STORE_EMAIL, cutoff),
        )
        for r in cursor.fetchall():
            if r["d"] in buckets and not is_dummy_email(r["email"] or ""):
                buckets[r["d"]]["signups"] += 1

        cursor.execute(
            """
            SELECT strftime('%Y-%m-%d', timestamp, 'unixepoch') as d, event_name, amount_inr
            FROM funnel_events
            WHERE COALESCE(is_admin, 0) = 0 AND COALESCE(is_test, 0) = 0 AND timestamp >= ?;
            """,
            (cutoff,),
        )
        for r in cursor.fetchall():
            d = r["d"]
            if d not in buckets:
                continue
            ev = r["event_name"]
            if ev == "search_query":
                buckets[d]["searches"] += 1
            elif ev in ("resume_upload", "resume_upload_success"):
                buckets[d]["resumes"] += 1
            elif ev == "checkout_start":
                buckets[d]["checkouts"] += 1
            elif ev == "purchase":
                buckets[d]["purchases"] += 1
                buckets[d]["revenue_inr"] += float(r["amount_inr"] or 0.0)

    res = {
        "labels": day_keys,
        "visits": [buckets[d]["visits"] for d in day_keys],
        "searches": [buckets[d]["searches"] for d in day_keys],
        "resumes": [buckets[d]["resumes"] for d in day_keys],
        "signups": [buckets[d]["signups"] for d in day_keys],
        "checkouts": [buckets[d]["checkouts"] for d in day_keys],
        "purchases": [buckets[d]["purchases"] for d in day_keys],
        "revenue_inr": [round(buckets[d]["revenue_inr"], 2) for d in day_keys],
    }
    return _cache_set(cache_key, res)


def get_crm_locations(window_days: int = 90) -> Dict[str, Any]:
    cache_key = f"locations:{window_days}"
    cached = _cache_get(cache_key)
    if cached is not None:
        return cached

    refresh_all_candidate_summaries()
    country_counts: Dict[str, int] = {}
    city_rows: Dict[str, Dict[str, Any]] = {}
    source_counts: Dict[str, int] = {"geoip": 0, "self_reported": 0, "timezone": 0, "unknown": 0}

    with get_db() as conn:
        cursor = conn.cursor()
        cursor.execute(
            """
            SELECT cs.location_city, cs.location_country, cs.location_source, u.email
            FROM candidate_summary cs
            JOIN users u ON u.id = cs.user_id
            WHERE COALESCE(u.deleted_at, 0) = 0 AND u.email != ?;
            """,
            (SYSTEM_STORE_EMAIL,),
        )
        for r in cursor.fetchall():
            if is_dummy_email(r["email"] or ""):
                continue
            city = (r["location_city"] or "").strip() or "Unspecified"
            country = (r["location_country"] or "").strip() or "Unspecified"
            src = (r["location_source"] or "unknown").strip()
            source_counts[src] = source_counts.get(src, 0) + 1
            country_counts[country] = country_counts.get(country, 0) + 1
            ck = f"{city}||{country}"
            if ck not in city_rows:
                city_rows[ck] = {"city": city, "country": country, "source": src, "count": 0}
            city_rows[ck]["count"] += 1

        # Also merge real traffic GeoIP distribution for anonymous visitors
        cursor.execute(
            """
            SELECT location, COUNT(DISTINCT COALESCE(NULLIF(anon_id, ''), visitor_hash)) as cnt
            FROM site_traffic
            WHERE is_bot = 0 AND COALESCE(is_admin, 0) = 0 AND COALESCE(is_test, 0) = 0 AND COALESCE(location, '') != ''
            GROUP BY location
            ORDER BY cnt DESC LIMIT 20;
            """
        )
        traffic_geo = [{"location": r["location"], "visitors": int(r["cnt"] or 0)} for r in cursor.fetchall()]

    sorted_countries = sorted(country_counts.items(), key=lambda x: x[1], reverse=True)
    top_countries = [{"country": k, "count": v} for k, v in sorted_countries[:8]]
    if len(sorted_countries) > 8:
        other_sum = sum(v for _, v in sorted_countries[8:])
        top_countries.append({"country": "Other Regions", "count": other_sum})

    sorted_cities = sorted(city_rows.values(), key=lambda x: x["count"], reverse=True)[:15]
    res = {
        "chart_labels": [c["country"] for c in top_countries],
        "chart_values": [c["count"] for c in top_countries],
        "top_cities": sorted_cities,
        "traffic_geo": traffic_geo,
        "source_breakdown": source_counts,
    }
    return _cache_set(cache_key, res)


def get_crm_search_demand(window_days: int = 30) -> Dict[str, Any]:
    cache_key = f"search_demand:{window_days}"
    cached = _cache_get(cache_key)
    if cached is not None:
        return cached

    cutoff = time.time() - max(1, int(window_days or 30)) * 86400
    role_stats: Dict[str, Dict[str, Any]] = {}
    loc_counts: Dict[str, int] = {}
    exp_counts: Dict[str, int] = {}
    mode_counts: Dict[str, int] = {}

    with get_db() as conn:
        cursor = conn.cursor()
        cursor.execute(
            """
            SELECT event_name, event_props, meta_json, timestamp
            FROM funnel_events
            WHERE event_name IN ('search_query', 'results_viewed', 'onboarding_step', 'onboarding_complete', 'filter_chip_click')
              AND COALESCE(is_admin, 0) = 0 AND COALESCE(is_test, 0) = 0
              AND timestamp >= ?
            ORDER BY timestamp DESC LIMIT 2000;
            """,
            (cutoff,),
        )
        for r in cursor.fetchall():
            props = {}
            for raw_j in (r["event_props"], r["meta_json"]):
                if raw_j:
                    try:
                        p = json.loads(raw_j)
                        if isinstance(p, dict):
                            props.update(p)
                    except Exception:
                        pass
            q = str(props.get("query") or props.get("target_role") or props.get("role") or "").strip()
            if q and len(q) >= 2:
                qk = q.lower()
                if qk not in role_stats:
                    role_stats[qk] = {"role": q[:60], "searches": 0, "zero_results": 0, "last_ts": float(r["timestamp"] or 0)}
                role_stats[qk]["searches"] += 1
                rc = props.get("result_count")
                if rc is None:
                    rc = props.get("total")
                if rc is not None:
                    try:
                        if int(rc) == 0:
                            role_stats[qk]["zero_results"] += 1
                    except (TypeError, ValueError):
                        pass

            loc = str(props.get("location") or "").strip()
            if loc and loc.lower() not in ("all", "any", "worldwide"):
                loc_counts[loc[:50]] = loc_counts.get(loc[:50], 0) + 1
            exp = str(props.get("exp") or props.get("experience_years") or "").strip()
            if exp:
                exp_counts[exp[:30]] = exp_counts.get(exp[:30], 0) + 1
            wm = str(props.get("work_mode") or "").strip()
            if wm and wm.lower() != "all":
                mode_counts[wm[:30]] = mode_counts.get(wm[:30], 0) + 1

    # Merge top_searched_roles from candidate_summary if search events are sparse
    with get_db() as conn:
        cursor = conn.cursor()
        cursor.execute("SELECT top_searched_roles_json, work_mode, preferred_exp FROM candidate_summary;")
        for r in cursor.fetchall():
            for rq in _safe_json_list(r["top_searched_roles_json"]):
                qk = str(rq).strip().lower()
                if qk and qk not in role_stats:
                    role_stats[qk] = {"role": str(rq).strip()[:60], "searches": 1, "zero_results": 0, "last_ts": time.time()}

    top_roles = sorted(role_stats.values(), key=lambda x: x["searches"], reverse=True)[:15]
    gap_roles = sorted([r for r in role_stats.values() if r["zero_results"] > 0], key=lambda x: x["zero_results"], reverse=True)[:10]

    ctrl = get_platform_controls()
    res = {
        "chart_labels": [r["role"] for r in top_roles[:10]],
        "chart_values": [r["searches"] for r in top_roles[:10]],
        "top_roles": top_roles,
        "zero_result_gaps": gap_roles,
        "top_locations": [{"location": k, "count": v} for k, v in sorted(loc_counts.items(), key=lambda x: x[1], reverse=True)[:10]],
        "experience_split": exp_counts,
        "work_mode_split": mode_counts,
        "trending_roles": ctrl.get("trending_roles") or [],
        "role_aliases": ctrl.get("role_aliases") or {},
    }
    return _cache_set(cache_key, res)


def get_crm_revenue_summary() -> Dict[str, Any]:
    cache_key = "revenue_summary"
    cached = _cache_get(cache_key)
    if cached is not None:
        return cached

    now = time.time()
    plan_counts = {"Free Plan": 0, "24h Day Sprint": 0, "1-Month Pro": 0, "3-Month Sprint": 0, "6-Month Dominance": 0}
    total_inr = 0.0
    mrr_inr = 0.0
    transactions = []
    abandons = []

    with get_db() as conn:
        cursor = conn.cursor()
        cursor.execute(
            """
            SELECT email, plan, is_paid, paid_until, COALESCE(deleted_at, 0) as deleted_at
            FROM users WHERE email != ?;
            """,
            (SYSTEM_STORE_EMAIL,),
        )
        for u in cursor.fetchall():
            if is_dummy_email(u["email"] or "") or float(u["deleted_at"] or 0) > 0:
                continue
            active_paid = bool(u["is_paid"]) and ((u["paid_until"] or 0) == 0 or float(u["paid_until"] or 0) > now)
            if not active_paid:
                plan_counts["Free Plan"] += 1
            else:
                pl = (u["plan"] or "vip_pass_30d").lower()
                if "day" in pl or "24h" in pl:
                    plan_counts["24h Day Sprint"] += 1
                    mrr_inr += 99
                elif "90" in pl or "3m" in pl:
                    plan_counts["3-Month Sprint"] += 1
                    mrr_inr += round(1499 / 3)
                elif "180" in pl or "6m" in pl:
                    plan_counts["6-Month Dominance"] += 1
                    mrr_inr += round(2499 / 6)
                else:
                    plan_counts["1-Month Pro"] += 1
                    mrr_inr += 699

        cursor.execute(
            """
            SELECT p.id, p.user_id, p.payment_id, p.order_id, p.amount_inr, p.plan_name, p.currency, p.status,
                   p.supporter_name, p.created_at, COALESCE(u.email, '') as user_email
            FROM payments p LEFT JOIN users u ON p.user_id = u.id
            ORDER BY p.created_at DESC LIMIT 80;
            """
        )
        for p in cursor.fetchall():
            amt = float(p["amount_inr"] or 0.0)
            pid = p["payment_id"] or ""
            oid = p["order_id"] or ""
            uid_val = p["user_id"] or ""
            u_em = p["user_email"] or (uid_val if "@" in uid_val else "")
            is_adm_grant = pid.startswith("adm_") or oid.startswith("order_adm_")
            is_test_pay = is_test_payment_record(pid, oid, uid_val, u_em, p["supporter_name"] or "", amt)
            if not is_test_pay and p["status"] == "captured" and amt > 0:
                total_inr += amt
            if is_test_pay and not is_adm_grant:
                continue
            ts = float(p["created_at"] or 0)
            transactions.append({
                "id": p["id"],
                "payment_id": pid,
                "order_id": oid,
                "user_email": u_em or uid_val,
                "amount_inr": amt,
                "plan_name": p["plan_name"] or "Almond Jobs Pro",
                "currency": p["currency"] or "INR",
                "status": "Admin Grant" if is_adm_grant else (p["status"] or "captured"),
                "created_at_str": time.strftime("%Y-%m-%d %H:%M", time.localtime(ts)) if ts else "",
            })

        cursor.execute(
            """
            SELECT email, full_name, payment_stage, paywall_seen_count, checkout_start_count, checkout_abandon_count, last_seen
            FROM candidate_summary
            WHERE payment_stage IN ('checkout_started', 'abandoned', 'paywall_seen')
            ORDER BY checkout_abandon_count DESC, checkout_start_count DESC, last_seen DESC
            LIMIT 25;
            """
        )
        for ar in cursor.fetchall():
            if is_dummy_email(ar["email"] or ""):
                continue
            ls = float(ar["last_seen"] or 0)
            abandons.append({
                "email": ar["email"],
                "full_name": ar["full_name"] or ar["email"].split("@")[0],
                "payment_stage": ar["payment_stage"],
                "paywall_seen_count": int(ar["paywall_seen_count"] or 0),
                "checkout_start_count": int(ar["checkout_start_count"] or 0),
                "checkout_abandon_count": int(ar["checkout_abandon_count"] or 0),
                "last_seen_str": time.strftime("%Y-%m-%d %H:%M", time.localtime(ls)) if ls else "",
            })

    res = {
        "total_revenue_inr": round(total_inr, 2),
        "estimated_mrr_inr": round(mrr_inr, 2),
        "plan_chart_labels": list(plan_counts.keys()),
        "plan_chart_values": list(plan_counts.values()),
        "transactions": transactions,
        "abandonment_queue": abandons,
        "pricing_tiers": get_dynamic_pricing(include_inactive=True),
    }
    return _cache_set(cache_key, res)


def get_crm_candidates_paginated(
    page: int = 1,
    per_page: int = 50,
    search: str = "",
    plan: str = "",
    lead_stage: str = "",
    location: str = "",
    role: str = "",
    payment_stage: str = "",
    include_test: bool = False,
    include_deleted: bool = False,
    sort_by: str = "last_seen",
) -> Dict[str, Any]:
    refresh_all_candidate_summaries()
    now = time.time()
    safe_page = max(1, int(page or 1))
    safe_per = max(1, min(100, int(per_page or 50)))

    with get_db() as conn:
        cursor = conn.cursor()
        cursor.execute(
            """
            SELECT u.id, u.email, u.full_name, u.plan, u.is_paid, u.paid_until, u.created_at, u.auth_provider,
                   COALESCE(u.device_model, '') as device_model,
                   COALESCE(u.suspended, 0) as suspended,
                   COALESCE(u.deleted_at, 0) as deleted_at,
                   cs.location_city, cs.location_country, cs.location_source,
                   cs.top_searched_roles_json, cs.resume_skills_json, cs.resume_uploaded,
                   cs.search_count, cs.job_click_count, cs.apply_click_count,
                   cs.payment_stage, cs.total_spent_inr, cs.lead_stage, cs.admin_tags_json,
                   cs.last_seen, cs.utm_source
            FROM users u
            LEFT JOIN candidate_summary cs ON cs.user_id = u.id
            WHERE u.email != ?;
            """,
            (SYSTEM_STORE_EMAIL,),
        )
        rows = cursor.fetchall()

    q_low = (search or "").strip().lower()
    loc_low = (location or "").strip().lower()
    role_low = (role or "").strip().lower()
    items = []

    for r in rows:
        em = (r["email"] or "").strip().lower()
        is_test = is_dummy_email(em)
        is_deleted = float(r["deleted_at"] or 0) > 0
        if not include_test and is_test:
            continue
        if not include_deleted and is_deleted:
            continue

        is_paid = bool(r["is_paid"]) and ((r["paid_until"] or 0) == 0 or float(r["paid_until"] or 0) > now)
        if plan == "pro" and not is_paid:
            continue
        if plan == "free" and is_paid:
            continue
        if plan == "suspended" and int(r["suspended"] or 0) == 0:
            continue

        l_stage = (r["lead_stage"] or ("Paid" if is_paid else "Cold"))
        if lead_stage and l_stage.lower() != lead_stage.lower():
            continue

        p_stage = (r["payment_stage"] or ("paid" if is_paid else "none"))
        if payment_stage and p_stage.lower() != payment_stage.lower():
            continue

        city = r["location_city"] or ""
        country = r["location_country"] or ""
        if loc_low and loc_low not in f"{city} {country}".lower():
            continue

        roles = _safe_json_list(r["top_searched_roles_json"] or "")
        if role_low and not any(role_low in str(x).lower() for x in roles):
            continue

        name = r["full_name"] or em.split("@")[0]
        if q_low and q_low not in f"{name} {em} {city} {country} {' '.join(roles)}".lower():
            continue

        last_ts = float(r["last_seen"] or r["created_at"] or 0)
        created_ts = float(r["created_at"] or 0)
        items.append({
            "id": r["id"],
            "email": em,
            "full_name": name,
            "plan": r["plan"] or "free",
            "is_paid": is_paid,
            "suspended": bool(int(r["suspended"] or 0)),
            "deleted": is_deleted,
            "is_dummy": is_test,
            "auth_provider": r["auth_provider"] or "email",
            "device_model": r["device_model"] or "Desktop Web",
            "location": f"{city}, {country}".strip(", ") or "Unspecified",
            "location_source": r["location_source"] or "unknown",
            "top_roles": roles[:3],
            "skills_count": len(_safe_json_list(r["resume_skills_json"] or "")),
            "resume_uploaded": bool(r["resume_uploaded"]),
            "search_count": int(r["search_count"] or 0),
            "apply_click_count": int(r["apply_click_count"] or 0),
            "payment_stage": p_stage,
            "total_spent_inr": round(float(r["total_spent_inr"] or 0), 2),
            "lead_stage": l_stage,
            "tags": _safe_json_list(r["admin_tags_json"] or ""),
            "utm_source": r["utm_source"] or "organic",
            "created_at": created_ts,
            "created_at_str": time.strftime("%Y-%m-%d", time.localtime(created_ts)) if created_ts else "",
            "last_seen": last_ts,
            "last_seen_str": time.strftime("%Y-%m-%d %H:%M", time.localtime(last_ts)) if last_ts else "",
        })

    if sort_by == "created_at":
        items.sort(key=lambda x: x["created_at"], reverse=True)
    elif sort_by == "search_count":
        items.sort(key=lambda x: x["search_count"], reverse=True)
    elif sort_by == "spent":
        items.sort(key=lambda x: x["total_spent_inr"], reverse=True)
    else:
        items.sort(key=lambda x: x["last_seen"], reverse=True)

    total = len(items)
    pages = max(1, (total + safe_per - 1) // safe_per)
    safe_page = min(safe_page, pages)
    start = (safe_page - 1) * safe_per
    return {
        "total": total,
        "page": safe_page,
        "per_page": safe_per,
        "pages": pages,
        "items": items[start : start + safe_per],
    }


def get_crm_candidate_detail(identifier: str) -> Optional[Dict[str, Any]]:
    ident = (identifier or "").strip()
    if not ident:
        return None
    with get_db() as conn:
        cursor = conn.cursor()
        cursor.execute(
            """
            SELECT id, email, full_name, is_paid, plan, paid_until, created_at, auth_provider,
                   COALESCE(device_model, '') as device_model,
                   COALESCE(suspended, 0) as suspended,
                   COALESCE(deleted_at, 0) as deleted_at,
                   COALESCE(age, 0) as age,
                   COALESCE(gender, '') as gender,
                   COALESCE(location, '') as profile_location,
                   COALESCE(phone, '') as phone,
                   COALESCE(searching_for, 'myself') as searching_for,
                   COALESCE(account_type, 'individual') as account_type
            FROM users WHERE id = ? OR LOWER(email) = ? LIMIT 1;
            """,
            (ident, ident.lower()),
        )
        u = cursor.fetchone()
    if not u:
        return None

    uid = u["id"]
    em = (u["email"] or "").lower()
    refresh_candidate_summary_for_user(uid, em)
    now = time.time()
    is_paid = bool(u["is_paid"]) and ((u["paid_until"] or 0) == 0 or float(u["paid_until"] or 0) > now)

    with get_db() as conn:
        cursor = conn.cursor()
        cursor.execute("SELECT * FROM candidate_summary WHERE user_id = ? LIMIT 1;", (uid,))
        cs = cursor.fetchone()

        cursor.execute(
            """
            SELECT event_name, utm_source, utm_campaign, amount_inr, event_props, meta_json, timestamp
            FROM funnel_events
            WHERE LOWER(user_email) = ?
            ORDER BY timestamp DESC LIMIT 80;
            """,
            (em,),
        )
        timeline = []
        for er in cursor.fetchall():
            props = {}
            for rj in (er["event_props"], er["meta_json"]):
                if rj:
                    try:
                        p = json.loads(rj)
                        if isinstance(p, dict):
                            props.update(p)
                    except Exception:
                        pass
            ts = float(er["timestamp"] or 0)
            timeline.append({
                "event_name": er["event_name"],
                "timestamp": ts,
                "time_str": time.strftime("%Y-%m-%d %H:%M:%S", time.localtime(ts)) if ts else "",
                "utm_source": er["utm_source"] or "",
                "amount_inr": float(er["amount_inr"] or 0),
                "summary": props.get("query") or props.get("company") or props.get("feature") or props.get("step_name") or props.get("file_name") or props.get("location") or "",
            })

        cursor.execute("SELECT id, payment_id, amount_inr, plan_name, currency, status, created_at FROM payments WHERE user_id = ? OR LOWER(payment_id) = ? ORDER BY created_at DESC LIMIT 20;", (uid, em))
        payments = [
            {
                "payment_id": p["payment_id"],
                "amount_inr": float(p["amount_inr"] or 0),
                "plan_name": p["plan_name"] or "",
                "status": p["status"] or "captured",
                "created_at_str": time.strftime("%Y-%m-%d %H:%M", time.localtime(float(p["created_at"] or 0))),
            }
            for p in cursor.fetchall()
        ]

        cursor.execute("SELECT company, role, status, applied_at FROM candidate_applications WHERE user_id = ? ORDER BY applied_at DESC LIMIT 25;", (uid,))
        apps = [
            {
                "company": a["company"],
                "role": a["role"],
                "status": a["status"],
                "applied_at_str": time.strftime("%Y-%m-%d", time.localtime(float(a["applied_at"] or 0))),
            }
            for a in cursor.fetchall()
        ]

    paid_until = float(u["paid_until"] or 0)
    return {
        "user_id": uid,
        "email": em,
        "full_name": u["full_name"] or em.split("@")[0],
        "age": int(u["age"] or 0),
        "gender": u["gender"] or "",
        "profile_location": u["profile_location"] or "",
        "phone": u["phone"] or "",
        "searching_for": u["searching_for"] or "myself",
        "account_type": u["account_type"] or "individual",
        "auth_provider": u["auth_provider"] or "email",
        "device_model": u["device_model"] or "Desktop Browser",
        "is_paid": is_paid,
        "plan": u["plan"] or "free",
        "paid_until_str": time.strftime("%Y-%m-%d %H:%M", time.localtime(paid_until)) if (is_paid and paid_until > 0) else "N/A",
        "suspended": bool(int(u["suspended"] or 0)),
        "deleted": float(u["deleted_at"] or 0) > 0,
        "created_at_str": time.strftime("%Y-%m-%d %H:%M", time.localtime(float(u["created_at"] or now))),
        "location": f"{cs['location_city'] or ''}, {cs['location_country'] or ''}".strip(", ") or "Unspecified" if cs else "Unspecified",
        "location_source": (cs["location_source"] if cs else "unknown") or "unknown",
        "top_searched_roles": _safe_json_list(cs["top_searched_roles_json"] if cs else ""),
        "preferred_locations": _safe_json_list(cs["preferred_locations_json"] if cs else ""),
        "preferred_exp": cs["preferred_exp"] if cs else "",
        "preferred_lpa": float(cs["preferred_lpa"] or 0) if cs else 0,
        "work_mode": cs["work_mode"] if cs else "",
        "resume_skills": _safe_json_list(cs["resume_skills_json"] if cs else ""),
        "resume_uploaded": bool(cs["resume_uploaded"]) if cs else False,
        "resume_file_name": cs["resume_file_name"] if cs else "",
        "search_count": int(cs["search_count"] or 0) if cs else 0,
        "job_click_count": int(cs["job_click_count"] or 0) if cs else 0,
        "apply_click_count": int(cs["apply_click_count"] or 0) if cs else 0,
        "ai_tool_count": int(cs["ai_tool_count"] or 0) if cs else 0,
        "payment_stage": (cs["payment_stage"] if cs else ("paid" if is_paid else "none")),
        "paywall_seen_count": int(cs["paywall_seen_count"] or 0) if cs else 0,
        "checkout_start_count": int(cs["checkout_start_count"] or 0) if cs else 0,
        "checkout_abandon_count": int(cs["checkout_abandon_count"] or 0) if cs else 0,
        "total_spent_inr": round(float(cs["total_spent_inr"] or 0), 2) if cs else 0,
        "lead_stage": (cs["lead_stage"] if cs else ("Paid" if is_paid else "Cold")),
        "manual_lead_stage": cs["manual_lead_stage"] if cs else "",
        "admin_notes": cs["admin_notes"] if cs else "",
        "admin_tags": _safe_json_list(cs["admin_tags_json"] if cs else ""),
        "utm_source": cs["utm_source"] if cs else "organic",
        "utm_campaign": cs["utm_campaign"] if cs else "",
        "utm_adset": cs["utm_adset"] if cs else "",
        "active_reminder": get_recovery_offer(em),
        "timeline": timeline,
        "payments": payments,
        "applications": apps,
    }


# ============================================================================
# Admin Candidate Account Controls (Suspend / Force-Logout / Soft-Delete / CRM)
# ============================================================================

def _resolve_user_by_ident(ident: str) -> Optional[Dict[str, str]]:
    clean = (ident or "").strip()
    if not clean:
        return None
    with get_db() as conn:
        cursor = conn.cursor()
        cursor.execute("SELECT id, email FROM users WHERE id = ? OR LOWER(email) = ? LIMIT 1;", (clean, clean.lower()))
        row = cursor.fetchone()
        if row:
            return {"id": row["id"], "email": row["email"]}
    return None


def suspend_user_admin(identifier: str, suspend: bool = True, actor_ip: str = "") -> Dict[str, Any]:
    u = _resolve_user_by_ident(identifier)
    if not u:
        return {"status": "error", "message": "Candidate account not found."}
    now = time.time()
    val = 1 if suspend else 0
    with get_db() as conn:
        cursor = conn.cursor()
        cursor.execute("UPDATE users SET suspended = ?, force_logout_before = ?, updated_at = ? WHERE id = ?;", (val, now if suspend else 0, now, u["id"]))
        conn.commit()
    invalidate_crm_cache()
    log_admin_audit("candidate_suspend" if suspend else "candidate_unsuspend", u["email"], f"user_id={u['id']}", actor_ip=actor_ip)
    return {"status": "success", "suspended": suspend, "message": f"Account {u['email']} {'suspended' if suspend else 'reactivated'}."}


def force_logout_user_admin(identifier: str, actor_ip: str = "") -> Dict[str, Any]:
    u = _resolve_user_by_ident(identifier)
    if not u:
        return {"status": "error", "message": "Candidate account not found."}
    now = time.time()
    with get_db() as conn:
        cursor = conn.cursor()
        cursor.execute("UPDATE users SET force_logout_before = ?, updated_at = ? WHERE id = ?;", (now, now, u["id"]))
        conn.commit()
    invalidate_crm_cache()
    log_admin_audit("candidate_force_logout", u["email"], f"force_logout_before={now}", actor_ip=actor_ip)
    return {"status": "success", "message": f"All active sessions invalidated for {u['email']}."}


def soft_delete_user_admin(identifier: str, actor_ip: str = "") -> Dict[str, Any]:
    u = _resolve_user_by_ident(identifier)
    if not u:
        return {"status": "error", "message": "Candidate account not found."}
    now = time.time()
    with get_db() as conn:
        cursor = conn.cursor()
        cursor.execute("UPDATE users SET deleted_at = ?, force_logout_before = ?, updated_at = ? WHERE id = ?;", (now, now, now, u["id"]))
        conn.commit()
    invalidate_crm_cache()
    log_admin_audit("candidate_soft_delete", u["email"], "Scheduled for 30d deletion", actor_ip=actor_ip)
    return {"status": "success", "message": f"Soft-deleted {u['email']} (reversible within 30 days)."}


def restore_user_admin(identifier: str, actor_ip: str = "") -> Dict[str, Any]:
    u = _resolve_user_by_ident(identifier)
    if not u:
        return {"status": "error", "message": "Candidate account not found."}
    now = time.time()
    with get_db() as conn:
        cursor = conn.cursor()
        cursor.execute("UPDATE users SET deleted_at = 0, suspended = 0, updated_at = ? WHERE id = ?;", (now, u["id"]))
        conn.commit()
    invalidate_crm_cache()
    log_admin_audit("candidate_restore", u["email"], "Restored account", actor_ip=actor_ip)
    return {"status": "success", "message": f"Restored {u['email']}."}


def purge_user_admin(identifier: str, actor_ip: str = "") -> Dict[str, Any]:
    u = _resolve_user_by_ident(identifier)
    if not u:
        return {"status": "error", "message": "Candidate account not found."}
    res = delete_user_account(u["id"], email=u["email"])
    if res.get("status") == "success":
        with get_db() as conn:
            conn.execute("DELETE FROM candidate_summary WHERE user_id = ? OR LOWER(email) = ?;", (u["id"], u["email"].lower()))
            conn.commit()
        invalidate_crm_cache()
        log_admin_audit("candidate_hard_purge", u["email"], f"Permanent delete id={u['id']}", actor_ip=actor_ip)
    return res


def update_candidate_crm_meta(
    identifier: str,
    notes: Optional[str] = None,
    tags: Optional[List[str]] = None,
    manual_lead_stage: Optional[str] = None,
    actor_ip: str = "",
) -> Dict[str, Any]:
    u = _resolve_user_by_ident(identifier)
    if not u:
        return {"status": "error", "message": "Candidate account not found."}
    refresh_candidate_summary_for_user(u["id"], u["email"])
    now = time.time()
    with get_db() as conn:
        cursor = conn.cursor()
        if notes is not None:
            cursor.execute("UPDATE candidate_summary SET admin_notes = ?, updated_at = ? WHERE user_id = ?;", (str(notes)[:2000], now, u["id"]))
        if tags is not None:
            clean_tags = [str(t).strip()[:32] for t in tags if str(t).strip()][:15]
            cursor.execute("UPDATE candidate_summary SET admin_tags_json = ?, updated_at = ? WHERE user_id = ?;", (json.dumps(clean_tags), now, u["id"]))
        if manual_lead_stage is not None:
            ms = manual_lead_stage.strip()
            if ms in ("", "Cold", "Warm", "Hot", "Paid", "Churned"):
                cursor.execute(
                    "UPDATE candidate_summary SET manual_lead_stage = ?, lead_stage = COALESCE(NULLIF(?, ''), lead_stage), updated_at = ? WHERE user_id = ?;",
                    (ms, ms, now, u["id"]),
                )
        conn.commit()
    if manual_lead_stage == "":
        refresh_candidate_summary_for_user(u["id"], u["email"])
    invalidate_crm_cache()
    log_admin_audit("candidate_crm_update", u["email"], f"stage={manual_lead_stage} tags={tags}", actor_ip=actor_ip)
    return {"status": "success", "message": f"Updated CRM profile for {u['email']}."}


def execute_bulk_candidate_action(targets: List[str], action: str, duration_days: int = 30, value: str = "", actor_ip: str = "") -> Dict[str, Any]:
    clean_targets = [str(t).strip() for t in (targets or []) if str(t).strip()][:100]
    if not clean_targets:
        return {"status": "error", "message": "No candidates selected."}
    done = 0
    for ident in clean_targets:
        u = _resolve_user_by_ident(ident)
        if not u:
            continue
        if action == "grant_vip":
            grant_vip_to_email(u["email"], duration_days=duration_days, granted_by="Admin Bulk")
            done += 1
        elif action == "revoke_vip":
            revoke_vip_from_email(u["email"])
            done += 1
        elif action == "suspend":
            suspend_user_admin(u["id"], suspend=True, actor_ip=actor_ip)
            done += 1
        elif action == "unsuspend":
            suspend_user_admin(u["id"], suspend=False, actor_ip=actor_ip)
            done += 1
        elif action == "set_stage":
            update_candidate_crm_meta(u["id"], manual_lead_stage=value, actor_ip=actor_ip)
            done += 1
    invalidate_crm_cache()
    log_admin_audit("bulk_candidate_action", f"{len(clean_targets)} targets", f"action={action} done={done} val={value}", actor_ip=actor_ip)
    return {"status": "success", "updated": done, "message": f"Applied '{action}' to {done} candidate(s)."}


# ============================================================================
# Live Accounts & Visitor Entry / Exit / Time-Spent Sessions Log
# ============================================================================

def _fmt_dwell(sec: int) -> str:
    s = max(0, int(sec or 0))
    if s < 60:
        return f"{s}s"
    m, rem = divmod(s, 60)
    if m < 60:
        return f"{m}m {rem}s"
    h, m_rem = divmod(m, 60)
    return f"{h}h {m_rem}m"


def get_sessions_activity_log(filter_mode: str = "all", search: str = "", limit: int = 100) -> Dict[str, Any]:
    """Return signed-in accounts and anonymous visitors with entry time, exit time, pages, and time spent."""
    safe_limit = max(10, min(200, int(limit or 100)))
    q_low = (search or "").strip().lower()
    now = time.time()

    user_status_by_email: Dict[str, Dict[str, Any]] = {}
    with get_db() as conn:
        cursor = conn.cursor()
        cursor.execute("SELECT email, full_name, is_paid, paid_until FROM users WHERE email != ?;", (SYSTEM_STORE_EMAIL,))
        for ur in cursor.fetchall():
            em = (ur["email"] or "").strip().lower()
            if em:
                paid_active = bool(ur["is_paid"]) and ((ur["paid_until"] or 0) == 0 or float(ur["paid_until"] or 0) > now)
                user_status_by_email[em] = {"full_name": ur["full_name"] or em.split("@")[0], "is_paid": paid_active}

        cursor.execute(
            '''
            SELECT COALESCE(NULLIF(anon_id, ''), visitor_hash) as skey,
                   MAX(COALESCE(NULLIF(user_email, ''), '')) as email,
                   MAX(COALESCE(NULLIF(user_name, ''), '')) as uname,
                   MAX(location) as location,
                   MAX(COALESCE(NULLIF(device_model, ''), device)) as device,
                   MAX(utm_source) as utm_source,
                   MIN(timestamp) as entry_ts,
                   MAX(timestamp) as exit_ts,
                   COUNT(*) as page_hits,
                   (SELECT path FROM site_traffic st2
                    WHERE COALESCE(NULLIF(st2.anon_id, ''), st2.visitor_hash) = COALESCE(NULLIF(site_traffic.anon_id, ''), site_traffic.visitor_hash)
                    ORDER BY st2.timestamp ASC LIMIT 1) as entry_path,
                   (SELECT path FROM site_traffic st3
                    WHERE COALESCE(NULLIF(st3.anon_id, ''), st3.visitor_hash) = COALESCE(NULLIF(site_traffic.anon_id, ''), site_traffic.visitor_hash)
                    ORDER BY st3.timestamp DESC LIMIT 1) as exit_path
            FROM site_traffic
            WHERE is_bot = 0 AND COALESCE(is_admin, 0) = 0 AND COALESCE(is_test, 0) = 0
              AND path NOT LIKE '/admin%' AND path NOT LIKE '/api/admin%'
            GROUP BY skey
            ORDER BY exit_ts DESC
            LIMIT 300;
            '''
        )
        t_rows = cursor.fetchall()

        cursor.execute(
            '''
            SELECT COALESCE(NULLIF(anon_id, ''), visitor_hash) as skey,
                   LOWER(COALESCE(user_email, '')) as email,
                   event_name,
                   event_props,
                   meta_json,
                   timestamp
            FROM funnel_events
            WHERE COALESCE(is_admin, 0) = 0 AND COALESCE(is_test, 0) = 0
            ORDER BY timestamp DESC
            LIMIT 1500;
            '''
        )
        ev_rows = cursor.fetchall()

    sess_map: Dict[str, Dict[str, Any]] = {}
    for tr in t_rows:
        skey = tr["skey"]
        em = (tr["email"] or "").strip().lower()
        if em and is_dummy_email(em):
            continue
        entry_ts = float(tr["entry_ts"] or now)
        exit_ts = float(tr["exit_ts"] or entry_ts)
        u_info = user_status_by_email.get(em, {})
        sess_map[skey] = {
            "session_key": skey,
            "email": em,
            "full_name": u_info.get("full_name") or tr["uname"] or (em.split("@")[0] if em else "Anonymous Visitor"),
            "is_signed_in": bool(em),
            "is_paid": bool(u_info.get("is_paid")),
            "location": tr["location"] or "Unknown",
            "device": tr["device"] or "Desktop Web",
            "utm_source": tr["utm_source"] or "organic",
            "entry_path": tr["entry_path"] or "/",
            "exit_path": tr["exit_path"] or "/",
            "entry_ts": entry_ts,
            "exit_ts": exit_ts,
            "dwell_sec": max(0, int(exit_ts - entry_ts)),
            "scroll_depth": 0,
            "last_event": "Page Visit",
            "consent_status": "pending",
            "job_interest": "",
            "browser_lang": "",
            "events_count": int(tr["page_hits"] or 1),
        }

    for er in ev_rows:
        skey = er["skey"]
        em = (er["email"] or "").strip().lower()
        if em and is_dummy_email(em):
            continue
        if skey not in sess_map:
            ts_v = float(er["timestamp"] or now)
            u_info = user_status_by_email.get(em, {})
            sess_map[skey] = {
                "session_key": skey,
                "email": em,
                "full_name": u_info.get("full_name") or (em.split("@")[0] if em else "Anonymous Visitor"),
                "is_signed_in": bool(em),
                "is_paid": bool(u_info.get("is_paid")),
                "location": "Web",
                "device": "Web",
                "utm_source": "organic",
                "entry_path": "/",
                "exit_path": "/",
                "entry_ts": ts_v,
                "exit_ts": ts_v,
                "dwell_sec": 0,
                "scroll_depth": 0,
                "last_event": er["event_name"],
                "consent_status": "pending",
                "job_interest": "",
                "browser_lang": "",
                "events_count": 0,
            }
        rec = sess_map[skey]
        rec["events_count"] += 1
        if em and not rec["email"]:
            rec["email"] = em
            rec["is_signed_in"] = True
            u_info = user_status_by_email.get(em, {})
            rec["full_name"] = u_info.get("full_name") or em.split("@")[0]
            rec["is_paid"] = bool(u_info.get("is_paid"))

        ts_v = float(er["timestamp"] or 0)
        if ts_v > rec["exit_ts"]:
            rec["exit_ts"] = ts_v
        if ts_v < rec["entry_ts"] and ts_v > 0:
            rec["entry_ts"] = ts_v

        props = {}
        for rj in (er["event_props"], er["meta_json"]):
            if rj:
                try:
                    parsed = json.loads(rj)
                    if isinstance(parsed, dict):
                        props.update(parsed)
                except Exception:
                    pass
        dw = int(props.get("dwell_time_seconds") or 0)
        if dw > rec["dwell_sec"]:
            rec["dwell_sec"] = dw
        sc = int(props.get("scroll_depth_percent") or 0)
        if sc > rec["scroll_depth"]:
            rec["scroll_depth"] = sc
        if props.get("exit_page"):
            rec["exit_path"] = str(props["exit_page"])[:80]
        if props.get("city_hint") and rec["location"] in ("Unknown", "Web", ""):
            c_h, co_h, _ = _normalize_city_country("", str(props["city_hint"]))
            if c_h:
                rec["location"] = f"{c_h}, {co_h}" if co_h and co_h != c_h else c_h
        if props.get("resolved_location") and rec["location"] in ("Unknown", "Web", "", "IN", "US"):
            rec["location"] = str(props["resolved_location"])[:80]
        if props.get("language") and not rec["browser_lang"]:
            rec["browser_lang"] = str(props["language"])[:24]
        ev_low = (er["event_name"] or "").lower()
        if rec["consent_status"] == "pending":
            if ev_low == "cookie_consent_default":
                rec["consent_status"] = "default_enabled"
            elif ev_low == "cookie_consent_accept":
                rec["consent_status"] = "accepted"
            elif ev_low == "cookie_consent_essential":
                rec["consent_status"] = "essential"
            elif ev_low == "cookie_consent_decline":
                rec["consent_status"] = "declined"
            elif props.get("consent_status") in ("default_enabled", "accepted", "essential", "declined", "opted_out"):
                rec["consent_status"] = props["consent_status"]
        if not rec["job_interest"]:
            ji = props.get("job_interest") if isinstance(props.get("job_interest"), dict) else {}
            role_hint = str(ji.get("preferred_role") or props.get("role") or props.get("query") or "").strip()
            loc_hint = str(ji.get("preferred_location") or props.get("location") or "").strip()
            if role_hint and loc_hint and loc_hint.lower() not in ("all", "any"):
                rec["job_interest"] = f"{role_hint} ({loc_hint})"[:72]
            elif role_hint:
                rec["job_interest"] = role_hint[:72]
            elif ev_low in ("job_apply_click", "onboarding_open", "onboarding_complete", "resume_upload", "resume_upload_success"):
                rec["job_interest"] = "Active Job Seeker"
        if rec["last_event"] == "Page Visit":
            rec["last_event"] = er["event_name"]

    sessions = list(sess_map.values())
    if filter_mode == "signed_in":
        sessions = [s for s in sessions if s["is_signed_in"]]
    elif filter_mode == "anonymous":
        sessions = [s for s in sessions if not s["is_signed_in"]]
    elif filter_mode == "dropoffs":
        sessions = [s for s in sessions if not s["is_paid"] and (s["dwell_sec"] < 30 or s["last_event"] in ("session_exit", "checkout_abandon", "auth_modal_close"))]

    if q_low:
        sessions = [s for s in sessions if q_low in f"{s['email']} {s['full_name']} {s['location']} {s['exit_path']} {s['last_event']}".lower()]

    sessions.sort(key=lambda x: x["exit_ts"], reverse=True)
    for s in sessions:
        s["entry_time_str"] = time.strftime("%Y-%m-%d %H:%M", time.localtime(s["entry_ts"]))
        s["exit_time_str"] = time.strftime("%Y-%m-%d %H:%M", time.localtime(s["exit_ts"]))
        s["dwell_display"] = _fmt_dwell(s["dwell_sec"])

    signed_count = sum(1 for s in sess_map.values() if s["is_signed_in"])
    anon_count = len(sess_map) - signed_count
    consent_accepted_count = sum(1 for s in sess_map.values() if s["consent_status"] in ("accepted", "default_enabled"))
    avg_dwell = round(sum(s["dwell_sec"] for s in sess_map.values()) / max(1, len(sess_map)))
    return {
        "total": len(sessions),
        "stats": {
            "total_sessions": len(sess_map),
            "signed_in_sessions": signed_count,
            "anonymous_sessions": anon_count,
            "consent_accepted_count": consent_accepted_count,
            "avg_dwell_display": _fmt_dwell(avg_dwell),
        },
        "sessions": sessions[:safe_limit],
    }
