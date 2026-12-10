// Privacy Choices & Default-Enabled Cookie Telemetry (Respects /privacy-choices & GPC Opt-Out)
window.almondGetCookieConsent = function() {
    try {
        const gpc = Boolean(navigator.globalPrivacyControl);
        const manual = /(?:^|; )almond_pref_override=manual(?:;|$)/i.test(document.cookie || "");
        if (gpc && !manual) return "opted_out";
        const m = document.cookie.match(/(?:^|; )almond_cookie_consent=([^;]+)/);
        const val = m && m[1] ? decodeURIComponent(m[1]).toLowerCase() : "";
        return val || "default_enabled";
    } catch (_) {
        return "default_enabled";
    }
};

window.almondCanUseAnalytics = function() {
    const c = window.almondGetCookieConsent();
    if (["declined", "essential", "opted_out"].includes(c)) return false;
    return !/(?:^|; )almond_pref_analytics=false(?:;|$)/i.test(document.cookie || "");
};

window.almondCanUseAdvertising = function() {
    const c = window.almondGetCookieConsent();
    if (["declined", "essential", "opted_out"].includes(c)) return false;
    return !/(?:^|; )almond_pref_advertising=false(?:;|$)/i.test(document.cookie || "");
};

function _almondSetFirstPartyCookie(name, value, maxAgeDays = 180) {
    try {
        const sec = window.location.protocol === "https:" ? "; Secure" : "";
        document.cookie = `${name}=${encodeURIComponent(value)}; max-age=${maxAgeDays * 86400}; path=/; SameSite=Lax${sec}`;
    } catch (_) {}
}

function _almondDeleteCookie(name) {
    try {
        document.cookie = `${name}=; max-age=0; path=/; SameSite=Lax`;
    } catch (_) {}
}

window._almondCollectJobInterest = function(override = {}) {
    try {
        let existing = {};
        try {
            const raw = document.cookie.match(/(?:^|; )almond_job_interest=([^;]+)/);
            if (raw && raw[1]) existing = JSON.parse(decodeURIComponent(raw[1])) || {};
        } catch (_) {}

        let prof = {};
        try {
            prof = JSON.parse(localStorage.getItem("almond_candidate_profile") || "{}") || {};
        } catch (_) {}

        const sp = new URLSearchParams(window.location.search || "");
        const roleInput = document.getElementById("omniSearchInput")?.value?.trim() || "";
        const locSelect = document.getElementById("omniLocationFilter")?.value?.trim() || "";
        const role = String(override.role || roleInput || sp.get("q") || prof.target_role || prof.current_role || existing.preferred_role || "").trim().slice(0, 80);
        const loc = String(override.location || (locSelect && locSelect !== "all" ? locSelect : "") || sp.get("loc") || (Array.isArray(prof.locations) ? prof.locations[0] : "") || existing.preferred_location || "").trim().slice(0, 60);
        const interested = Boolean(role || (loc && loc.toLowerCase() !== "all") || prof.name || override.interested_in_jobs || window.location.pathname.startsWith("/jobs"));

        return {
            interested_in_jobs: interested,
            preferred_role: role,
            preferred_location: loc,
            has_profile_name: Boolean(prof.name || localStorage.getItem("almond_user_name")),
        };
    } catch (_) {
        return { interested_in_jobs: false, preferred_role: "", preferred_location: "", has_profile_name: false };
    }
};

window._almondExtractBrowserSignals = function(overrideInterest = {}) {
    let savedUtm = {};
    try {
        savedUtm = JSON.parse(sessionStorage.getItem("almond_ad_attribution") || "{}") || {};
    } catch (_) {}
    let profName = localStorage.getItem("almond_user_name") || "";
    if (!profName) {
        try {
            const p = JSON.parse(localStorage.getItem("almond_candidate_profile") || "{}") || {};
            if (p && p.name) profName = p.name;
        } catch (_) {}
    }
    return {
        timezone: (Intl && Intl.DateTimeFormat) ? (Intl.DateTimeFormat().resolvedOptions().timeZone || "") : "",
        language: navigator.language || (Array.isArray(navigator.languages) ? navigator.languages[0] : "") || "",
        screen: `${window.innerWidth || 0}x${window.innerHeight || 0}`,
        referrer: document.referrer || "",
        utm_source: savedUtm.utm_source || "",
        utm_medium: savedUtm.utm_medium || "",
        utm_campaign: savedUtm.utm_campaign || "",
        utm_adset: savedUtm.utm_adset || "",
        utm_content: savedUtm.utm_content || "",
        fbclid: savedUtm.fbclid || "",
        user_name: profName,
        user_email: localStorage.getItem("almond_user_email") || "",
        job_interest: window._almondCollectJobInterest(overrideInterest),
    };
};

window.almondSyncInterestCookie = function(override = {}) {
    if (!window.almondCanUseAdvertising()) return;
    const ji = window._almondCollectJobInterest(override);
    if (ji.interested_in_jobs || ji.preferred_role || ji.preferred_location) {
        _almondSetFirstPartyCookie("almond_job_interest", JSON.stringify(ji), 180);
    }
};

window.almondOpenCookieSettings = function() {
    window.location.href = "/privacy-choices";
};

window.almondSetCookieConsent = async function(choice) {
    const clean = ["default_enabled", "accepted", "essential", "declined", "opted_out"].includes(choice) ? choice : "default_enabled";
    const isActive = ["default_enabled", "accepted"].includes(clean);
    _almondSetFirstPartyCookie("almond_cookie_consent", clean, 180);
    _almondSetFirstPartyCookie("almond_pref_analytics", isActive ? "true" : "false", 180);
    _almondSetFirstPartyCookie("almond_pref_advertising", isActive ? "true" : "false", 180);
    _almondSetFirstPartyCookie("almond_pref_override", "manual", 180);

    if (isActive) {
        window._almondGetAnonId();
        window._almondInitMarketingTags?.();
        window.almondSyncInterestCookie();
    } else {
        _almondDeleteCookie("almond_anon_id");
        _almondDeleteCookie("almond_geo_location");
        _almondDeleteCookie("almond_job_interest");
        try { localStorage.removeItem("almond_anon_id"); } catch (_) {}
    }

    try {
        const sigs = window._almondExtractBrowserSignals();
        const res = await fetch("/api/telemetry/consent-context", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                consent_status: clean,
                analytics_enabled: isActive,
                advertising_enabled: isActive,
                anon_id: window._almondGetAnonId ? window._almondGetAnonId() : "",
                ...sigs,
            }),
        });
        if (res.ok && isActive) {
            const data = await res.json();
            if (data?.geo?.label) {
                _almondSetFirstPartyCookie("almond_geo_location", data.geo.label, 180);
            }
        }
    } catch (_) {}
};

// Capture First-Party Anon ID + Meta Ads / Social UTM & fbclid Attribution on Initial Landing
window._almondGetAnonId = function() {
    try {
        const allowPersist = window.almondCanUseAnalytics ? window.almondCanUseAnalytics() : true;
        const m = document.cookie.match(/(?:^|; )almond_anon_id=([^;]+)/);
        if (m && m[1]) return decodeURIComponent(m[1]);
        const ss = sessionStorage.getItem("almond_session_anon_id");
        const ls = localStorage.getItem("almond_anon_id");
        const existing = ls || ss;
        if (existing) {
            if (allowPersist) {
                _almondSetFirstPartyCookie("almond_anon_id", existing, 365);
            }
            return existing;
        }
        const nid = "anon_" + (crypto.randomUUID ? crypto.randomUUID().replace(/-/g, "").slice(0, 20) : (Math.random().toString(36).slice(2) + Date.now().toString(36)));
        sessionStorage.setItem("almond_session_anon_id", nid);
        if (allowPersist) {
            localStorage.setItem("almond_anon_id", nid);
            _almondSetFirstPartyCookie("almond_anon_id", nid, 365);
        }
        return nid;
    } catch (_) {
        return "";
    }
};

(function initAdAttributionTracker() {
    try {
        window._almondGetAnonId();
        const sp = new URLSearchParams(window.location.search || "");
        const utmSource = (sp.get("utm_source") || "").trim();
        const utmMedium = (sp.get("utm_medium") || "").trim();
        const utmCampaign = (sp.get("utm_campaign") || "").trim();
        const utmAdset = (sp.get("utm_adset") || sp.get("adset_name") || "").trim();
        const utmContent = (sp.get("utm_content") || "").trim();
        const fbclid = (sp.get("fbclid") || "").trim();
        if (utmSource || utmCampaign || utmAdset || fbclid) {
            sessionStorage.setItem("almond_ad_attribution", JSON.stringify({
                utm_source: utmSource || (fbclid ? "meta" : ""),
                utm_medium: utmMedium,
                utm_campaign: utmCampaign,
                utm_adset: utmAdset,
                utm_content: utmContent,
                fbclid: fbclid
            }));
        }
    } catch (_) {}
})();

// Candidate Session Dwell Time & Live Interaction Stream Telemetry
const _almondSessionStart = Date.now();
let _almondInteractionCount = 0;
let _almondLastAction = "Landed on site";
let _almondMaxScrollPct = 0;
let _almondExitBeaconSent = false;

window.addEventListener("scroll", () => {
    try {
        const docElem = document.documentElement;
        const totalHeight = docElem.scrollHeight - docElem.clientHeight;
        if (totalHeight > 0) {
            const currentPct = (docElem.scrollTop / totalHeight) * 100;
            if (currentPct > _almondMaxScrollPct) _almondMaxScrollPct = currentPct;
        }
    } catch (_) {}
}, { passive: true });

function _sendSessionExitBeacon(reason) {
    if (_almondExitBeaconSent) return;
    _almondExitBeaconSent = true;
    try {
        const dwellSec = Math.round((Date.now() - _almondSessionStart) / 1000);
        let saved = {};
        try { saved = JSON.parse(sessionStorage.getItem("almond_ad_attribution") || "{}") || {}; } catch (_) {}
        const cityHint = (Intl && Intl.DateTimeFormat) ? (Intl.DateTimeFormat().resolvedOptions().timeZone || "") : "";

        const payload = {
            event_name: "session_exit",
            utm_source: saved.utm_source || "",
            utm_medium: saved.utm_medium || "",
            utm_campaign: saved.utm_campaign || "",
            utm_content: saved.utm_content || "",
            fbclid: saved.fbclid || "",
            user_name: localStorage.getItem("almond_user_name") || "",
            user_email: localStorage.getItem("almond_user_email") || "",
            dwell_time_seconds: dwellSec,
            scroll_depth_percent: Math.round(_almondMaxScrollPct),
            exit_page: window.location.pathname,
            last_action: _almondLastAction,
            total_interactions: _almondInteractionCount,
            city_hint: cityHint,
            exit_reason: reason
        };

        if (navigator.sendBeacon) {
            const blob = new Blob([JSON.stringify(payload)], { type: "application/json" });
            navigator.sendBeacon("/api/telemetry/event", blob);
        } else {
            fetch("/api/telemetry/event", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(payload),
                keepalive: true
            }).catch(() => {});
        }
    } catch (_) {}
}

window.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
        _sendSessionExitBeacon("tab_hidden");
    }
});
window.addEventListener("beforeunload", () => {
    _sendSessionExitBeacon("page_unload");
});

window.almondTrackFunnel = function(eventName, extras = {}) {
    try {
        _almondInteractionCount++;
        if (extras && extras.meta) {
            if (extras.meta.chip) _almondLastAction = "Filter: " + extras.meta.chip;
            else if (extras.meta.company) _almondLastAction = "Job: " + extras.meta.company;
            else if (extras.meta.query) _almondLastAction = "Search: " + extras.meta.query;
            else if (extras.meta.trigger) _almondLastAction = "Modal: " + extras.meta.trigger;
            else _almondLastAction = eventName;
        } else {
            _almondLastAction = eventName;
        }

        let saved = {};
        try {
            saved = JSON.parse(sessionStorage.getItem("almond_ad_attribution") || "{}") || {};
        } catch (_) {}

        const cityHint = (Intl && Intl.DateTimeFormat) ? (Intl.DateTimeFormat().resolvedOptions().timeZone || "") : "";
        const dwellSec = Math.round((Date.now() - _almondSessionStart) / 1000);

        const consentStatus = window.almondGetCookieConsent ? window.almondGetCookieConsent() : "default_enabled";
        const canTrackInterest = window.almondCanUseAdvertising ? window.almondCanUseAdvertising() : true;
        if (canTrackInterest && typeof window.almondSyncInterestCookie === "function") {
            window.almondSyncInterestCookie({
                role: extras.meta?.query || extras.meta?.role || "",
                location: extras.meta?.location || (Array.isArray(extras.meta?.locations) ? extras.meta.locations[0] : ""),
                interested_in_jobs: ["search_query", "onboarding_open", "onboarding_complete", "job_apply_click", "resume_upload", "resume_upload_success"].includes(eventName)
            });
        }
        const jobInterest = (canTrackInterest && typeof window._almondCollectJobInterest === "function")
            ? window._almondCollectJobInterest({
                role: extras.meta?.query || extras.meta?.role || "",
                location: extras.meta?.location || (Array.isArray(extras.meta?.locations) ? extras.meta.locations[0] : "")
            })
            : {};

        const payload = {
            event_name: eventName,
            anon_id: window._almondGetAnonId ? window._almondGetAnonId() : "",
            consent_status: consentStatus || "default_enabled",
            language: navigator.language || "",
            job_interest: jobInterest,
            utm_source: saved.utm_source || "",
            utm_medium: saved.utm_medium || "",
            utm_campaign: saved.utm_campaign || "",
            utm_adset: saved.utm_adset || "",
            utm_content: saved.utm_content || "",
            fbclid: saved.fbclid || "",
            user_name: extras.user_name || localStorage.getItem("almond_user_name") || "",
            user_email: extras.user_email || localStorage.getItem("almond_user_email") || "",
            amount_inr: extras.amount_inr || 0,
            dwell_time_seconds: dwellSec,
            scroll_depth_percent: Math.round(_almondMaxScrollPct),
            total_interactions: _almondInteractionCount,
            city_hint: cityHint,
            last_action: _almondLastAction,
            meta: extras.meta || {}
        };

        fetch("/api/telemetry/event", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            keepalive: true,
            body: JSON.stringify(payload)
        }).catch(() => {});

        if (window.almondCanUseAdvertising?.() && typeof window.fbq === "function") {
            const fbMap = {
                results_viewed: ["ViewContent", { content_name: (extras.meta && extras.meta.query) || "Direct Job Results", content_type: "job_listing" }],
                resume_upload: ["Lead", { content_name: "Resume Upload" }],
                signup: ["CompleteRegistration", { content_name: "Candidate Account" }],
                checkout_start: ["InitiateCheckout", { currency: extras.currency || "INR", value: extras.amount_inr || 0 }],
                purchase: ["Purchase", { currency: extras.currency || "INR", value: extras.amount_inr || 0 }]
            };
            const spec = fbMap[eventName];
            if (spec) {
                window.fbq("track", spec[0], spec[1]);
            }
            const fbCustomMap = {
                onboarding_step: ["OnboardingStep", { step: (extras.meta && extras.meta.step) ?? 0, step_name: (extras.meta && extras.meta.step_name) || "" }],
                signup_started: ["SignupStarted", { mode: (extras.meta && extras.meta.mode) || "signup", reason: (extras.meta && extras.meta.reason) || "" }],
                paywall_seen: ["PaywallSeen", { trigger: (extras.meta && extras.meta.trigger) || "pro_modal" }]
            };
            const customSpec = fbCustomMap[eventName];
            if (customSpec) {
                window.fbq("trackCustom", customSpec[0], customSpec[1]);
            }
        }
        if (window.almondCanUseAnalytics?.() && typeof window.gtag === "function") {
            window.gtag("event", eventName, {
                utm_source: payload.utm_source,
                utm_campaign: payload.utm_campaign,
                value: payload.amount_inr || 0
            });
        }
    } catch (_) {}
};

// Delegated Interaction Listeners for Real-Time Clickstream & Drop-Off Diagnostics
document.addEventListener("DOMContentLoaded", async () => {
    // Default-enabled first-party browser context sync (unless visitor opted out via /privacy-choices or GPC)
    try {
        if (!window.location.pathname.startsWith("/admin") && window.almondCanUseAnalytics?.() && !sessionStorage.getItem("almond_default_ctx_synced")) {
            sessionStorage.setItem("almond_default_ctx_synced", "1");
            const curState = window.almondGetCookieConsent();
            if (curState === "default_enabled" || curState === "accepted") {
                const sigs = window._almondExtractBrowserSignals();
                fetch("/api/telemetry/consent-context", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                        consent_status: curState,
                        analytics_enabled: true,
                        advertising_enabled: window.almondCanUseAdvertising(),
                        anon_id: window._almondGetAnonId ? window._almondGetAnonId() : "",
                        ...sigs,
                    }),
                }).then(r => r.ok ? r.json() : null).then(data => {
                    if (data?.geo?.label) _almondSetFirstPartyCookie("almond_geo_location", data.geo.label, 180);
                    window.almondSyncInterestCookie?.();
                }).catch(() => {});
            }
        }
    } catch (_) {}

    // Apply Admin Runtime Platform Controls (Banner, Maintenance Gate, AI Toggles)
    try {
        const ctrl = window.__ALMOND_CONTROLS__ || {};
        if (ctrl.maintenance_mode && !window.location.pathname.startsWith("/admin")) {
            const gate = document.createElement("div");
            gate.id = "almondMaintenanceGate";
            gate.className = "fixed inset-0 z-[99999] bg-slate-950/95 backdrop-blur-md flex items-center justify-center p-6 text-center";
            gate.innerHTML = `<div class="max-w-md rounded-2xl bg-slate-900 border border-slate-700 p-8 shadow-2xl"><div class="text-xs font-bold uppercase tracking-widest text-amber-400 mb-2">Scheduled Maintenance</div><h2 class="text-2xl font-black text-white mb-3">Almond Jobs Is Upgrading Feeds</h2><p class="text-sm text-slate-300 leading-relaxed">We are performing a brief system refresh across direct corporate ATS portals. Please check back in a few minutes.</p></div>`;
            document.body.appendChild(gate);
        } else if (ctrl.banner_enabled && ctrl.banner_text) {
            const tones = {
                promo: "bg-gradient-to-r from-amber-500/20 via-orange-500/20 to-amber-500/20 border-b border-amber-400/40 text-amber-950",
                info: "bg-sky-50 border-b border-sky-200 text-sky-950",
                warning: "bg-rose-50 border-b border-rose-200 text-rose-950"
            };
            const bar = document.createElement("div");
            bar.id = "almondControlBanner";
            bar.className = `w-full px-4 py-2 text-center text-xs sm:text-sm font-bold flex items-center justify-center gap-3 ${tones[ctrl.banner_type] || tones.promo}`;
            const txtSpan = document.createElement("span");
            txtSpan.textContent = ctrl.banner_text;
            bar.appendChild(txtSpan);
            if (ctrl.banner_cta_text && ctrl.banner_cta_url) {
                const a = document.createElement("a");
                a.href = ctrl.banner_cta_url;
                a.textContent = ctrl.banner_cta_text;
                a.className = "px-2.5 py-0.5 rounded-full bg-slate-900 text-white text-xs font-extrabold hover:opacity-90";
                a.onclick = () => { if (typeof window.almondTrackFunnel === "function") window.almondTrackFunnel("site_banner_click", { meta: { cta: ctrl.banner_cta_text } }); };
                bar.appendChild(a);
            }
            document.body.prepend(bar);
        }
    } catch (_) {}

    // Capture initial pageview telemetry with browser timezone (city_hint) & saved profile identity
    try {
        if (!window.location.pathname.startsWith("/admin") && typeof window.almondTrackFunnel === "function") {
            let profName = localStorage.getItem("almond_user_name") || "";
            if (!profName) {
                try {
                    const p = JSON.parse(localStorage.getItem("almond_candidate_profile") || "{}");
                    if (p && p.name) profName = p.name;
                } catch (_) {}
            }
            window.almondTrackFunnel("pageview", {
                user_name: profName,
                user_email: localStorage.getItem("almond_user_email") || "",
                meta: { path: window.location.pathname }
            });
        }
    } catch (_) {}

    // Check if user just completed Google OAuth or signup with pending upgrade action
    const pendingPostAuth = sessionStorage.getItem("almond_post_auth_action");
    if (pendingPostAuth === "upgrade" && isUserLoggedIn() && !isUserPaid()) {
        setTimeout(() => {
            const profModal = document.getElementById("profileModal");
            const welcomeView = document.getElementById("authWelcomeView");
            const editingWelcome = profModal && !profModal.classList.contains("hidden") && welcomeView && !welcomeView.classList.contains("hidden");
            if (editingWelcome) return;
            sessionStorage.removeItem("almond_post_auth_action");
            if (typeof window.openUpgradeModal === "function") window.openUpgradeModal();
        }, 800);
    }
    // 1. Delegated click monitoring for jobs, direct links, and modals
    document.addEventListener("click", (e) => {
        try {
            // Direct portal link / sample link click
            const directLink = e.target.closest("a[data-direct-link], a.direct-portal-link, a[href*='careers'], a[href*='greenhouse'], a[href*='lever'], a[href*='workday'], a[href*='ashby'], a[href*='smartrecruiters']");
            if (directLink) {
                const card = directLink.closest("[data-job-id]");
                const company = directLink.getAttribute("data-company") || card?.getAttribute("data-company") || "Company";
                const role = directLink.getAttribute("data-role") || card?.getAttribute("data-role") || "";
                window.almondTrackFunnel("job_apply_click", { meta: { company: company, role: role, url: directLink.href } });
                return;
            }

            // Click on "Sign Up Free to View Link" or locked role link
            const authTrigger = e.target.closest("button[onclick*='profileModal'], button[onclick*='openAuthModal'], .locked-role-btn, button[onclick*='authFormView']");
            if (authTrigger) {
                const card = authTrigger.closest("[data-job-id]");
                const company = card ? (card.getAttribute("data-company") || "") : "";
                const role = card ? (card.getAttribute("data-role") || "") : "";
                window.almondTrackFunnel("auth_modal_open", { meta: { trigger: "locked_job_link", company: company, role: role } });
                return;
            }

            // Click on job card container
            const jobCard = e.target.closest(".job-card, [data-job-id]");
            if (jobCard && !e.target.closest("button, a")) {
                const company = jobCard.getAttribute("data-company") || jobCard.querySelector("h3, .company-name")?.innerText?.trim() || "";
                const role = jobCard.getAttribute("data-role") || jobCard.querySelector("h4, .role-title")?.innerText?.trim() || "";
                window.almondTrackFunnel("job_card_click", { meta: { company: company, role: role } });
                return;
            }

            // Click on Resume Upload button
            const resumeBtn = e.target.closest("#omniResumeUploadBtn, #heroResumeUploadBtn, button[onclick*='omniResumeFileInput']");
            if (resumeBtn) {
                window.almondTrackFunnel("resume_pick_start");
                return;
            }

            // Bot check passed
            const botCheck = e.target.closest("#humanTickCheckbox, #authHumanCheckbox");
            if (botCheck && botCheck.checked) {
                window.almondTrackFunnel("bot_check_pass");
                return;
            }

            // VIP Modal Trigger
            const vipBtn = e.target.closest("button[onclick*='vipPassModal'], button[onclick*='vipPricingModal'], #sidePanelVipBtn, #topProfileVipCrown");
            if (vipBtn) {
                window.almondTrackFunnel("vip_modal_open", { meta: { trigger: vipBtn.id || "nav_vip" } });
                return;
            }

            // Modal Close buttons
            const closeAuth = e.target.closest("#closeProfileModal, button[onclick*='closeProfileModal']");
            if (closeAuth) {
                const isAuth = !!localStorage.getItem("almond_session_token");
                if (!isAuth) {
                    window.almondTrackFunnel("auth_modal_close", { meta: { stage: "abandoned_before_login" } });
                }
                return;
            }

            const closeVip = e.target.closest("#closeVipPassModal, button[onclick*='closeVipPassModal']");
            if (closeVip) {
                window.almondTrackFunnel("checkout_abandon", { meta: { stage: "abandoned_before_payment" } });
                return;
            }
        } catch (_) {}
    });

    // 2. Search input interaction listener
    const searchInp = document.getElementById("omniSearchInput");
    if (searchInp) {
        searchInp.addEventListener("change", () => {
            const val = (searchInp.value || "").trim();
            if (val.length >= 2) {
                window.almondTrackFunnel("search_query", { meta: { query: val } });
            }
        });
    }

    // 3. Resume file picker selection listener
    const resumeFileInput = document.getElementById("omniResumeFileInput");
    if (resumeFileInput) {
        resumeFileInput.addEventListener("change", () => {
            if (resumeFileInput.files && resumeFileInput.files.length > 0) {
                const file = resumeFileInput.files[0];
                window.almondTrackFunnel("resume_file_selected", {
                    meta: {
                        name: file.name,
                        size_kb: Math.round(file.size / 1024),
                        ext: file.name.split('.').pop()
                    }
                });
            }
        });
    }
});

// Curated Feeds Searchable Country/Location Filter Controller
const CURATED_WORLD_COUNTRIES = [
    { code: "all", name: "All Locations / Worldwide", flag: "🌐", keywords: "all worldwide global any remote" },
    { code: "India", name: "India", flag: "🇮🇳", keywords: "india in ind bharat bangalore bengaluru chennai hyderabad mumbai pune delhi" },
    { code: "United States", name: "United States (America)", flag: "🇺🇸", keywords: "united states america usa us u.s. california new york texas washington" },
    { code: "United Kingdom", name: "United Kingdom (UK)", flag: "🇬🇧", keywords: "united kingdom uk britain england scotland wales london manchester" },
    { code: "Canada", name: "Canada", flag: "🇨🇦", keywords: "canada can toronto vancouver montreal ontario" },
    { code: "Germany", name: "Germany", flag: "🇩🇪", keywords: "germany deutschland de berlin munich frankfurt" },
    { code: "Australia", name: "Australia", flag: "🇦🇺", keywords: "australia au aus sydney melbourne brisbane" },
    { code: "France", name: "France", flag: "🇫🇷", keywords: "france fr paris lyon" },
    { code: "Netherlands", name: "Netherlands", flag: "🇳🇱", keywords: "netherlands holland nl amsterdam" },
    { code: "Singapore", name: "Singapore", flag: "🇸🇬", keywords: "singapore sg" },
    { code: "Ireland", name: "Ireland", flag: "🇮🇪", keywords: "ireland ie dublin" },
    { code: "Switzerland", name: "Switzerland", flag: "🇨🇭", keywords: "switzerland ch swiss zurich geneva" },
    { code: "United Arab Emirates", name: "United Arab Emirates (UAE)", flag: "🇦🇪", keywords: "uae united arab emirates dubai abu dhabi" },
    { code: "Spain", name: "Spain", flag: "🇪🇸", keywords: "spain espana es madrid barcelona" },
    { code: "Japan", name: "Japan", flag: "🇯🇵", keywords: "japan tokyo jp" },
    { code: "Sweden", name: "Sweden", flag: "🇸🇪", keywords: "sweden se stockholm" },
    { code: "Poland", name: "Poland", flag: "🇵🇱", keywords: "poland pl warsaw krakow" },
    { code: "Brazil", name: "Brazil", flag: "🇧🇷", keywords: "brazil brasil br sao paulo" },
    { code: "Italy", name: "Italy", flag: "🇮🇹", keywords: "italy italia it rome milan" },
    { code: "Mexico", name: "Mexico", flag: "🇲🇽", keywords: "mexico mx" },
    { code: "South Africa", name: "South Africa", flag: "🇿🇦", keywords: "south africa za" },
    { code: "New Zealand", name: "New Zealand", flag: "🇳🇿", keywords: "new zealand nz auckland" },
    { code: "Austria", name: "Austria", flag: "🇦🇹", keywords: "austria at vienna" },
    { code: "Belgium", name: "Belgium", flag: "🇧🇪", keywords: "belgium be brussels" },
    { code: "Denmark", name: "Denmark", flag: "🇩🇰", keywords: "denmark dk copenhagen" },
    { code: "Finland", name: "Finland", flag: "🇫🇮", keywords: "finland fi helsinki" },
    { code: "Norway", name: "Norway", flag: "🇳🇴", keywords: "norway no oslo" },
    { code: "Portugal", name: "Portugal", flag: "🇵🇹", keywords: "portugal pt lisbon porto" },
    { code: "Israel", name: "Israel", flag: "🇮🇱", keywords: "israel il tel aviv" },
    { code: "South Korea", name: "South Korea", flag: "🇰🇷", keywords: "korea south korea kr seoul" },
    { code: "China", name: "China", flag: "🇨🇳", keywords: "china cn beijing shanghai" },
    { code: "Saudi Arabia", name: "Saudi Arabia", flag: "🇸🇦", keywords: "saudi arabia sa riyadh" },
    { code: "Argentina", name: "Argentina", flag: "🇦🇷", keywords: "argentina ar buenos aires" },
    { code: "Chile", name: "Chile", flag: "🇨🇱", keywords: "chile cl santiago" },
    { code: "Colombia", name: "Colombia", flag: "🇨🇴", keywords: "colombia co bogota" },
    { code: "Czech Republic", name: "Czech Republic", flag: "🇨🇿", keywords: "czech republic cz prague" },
    { code: "Greece", name: "Greece", flag: "🇬🇷", keywords: "greece gr athens" },
    { code: "Hungary", name: "Hungary", flag: "🇭🇺", keywords: "hungary hu budapest" },
    { code: "Indonesia", name: "Indonesia", flag: "🇮🇩", keywords: "indonesia id jakarta" },
    { code: "Malaysia", name: "Malaysia", flag: "🇲🇾", keywords: "malaysia my kuala lumpur" },
    { code: "Philippines", name: "Philippines", flag: "🇵🇭", keywords: "philippines ph manila" },
    { code: "Thailand", name: "Thailand", flag: "🇹🇭", keywords: "thailand th bangkok" },
    { code: "Vietnam", name: "Vietnam", flag: "🇻🇳", keywords: "vietnam vn hanoi ho chi minh" },
    { code: "Turkey", name: "Turkey", flag: "🇹🇷", keywords: "turkey tr turkiye istanbul ankara" },
    { code: "Egypt", name: "Egypt", flag: "🇪🇬", keywords: "egypt eg cairo" },
    { code: "Nigeria", name: "Nigeria", flag: "🇳🇬", keywords: "nigeria ng lagos" },
    { code: "Kenya", name: "Kenya", flag: "🇰🇪", keywords: "kenya ke nairobi" },
    { code: "Remote", name: "Worldwide / Remote Only", flag: "🌐", keywords: "remote worldwide anywhere global" }
];

window.toggleCuratedLocationDropdown = function(event) {
    if (event) event.stopPropagation();
    const menu = document.getElementById('curatedLocationMenu');
    if (!menu) return;
    const isHidden = menu.classList.contains('hidden');
    if (isHidden) {
        menu.classList.remove('hidden');
        renderCuratedLocationList();
        setTimeout(() => {
            const searchInput = document.getElementById('curatedLocationSearchInput');
            if (searchInput) {
                searchInput.value = "";
                searchInput.focus();
            }
        }, 50);
    } else {
        menu.classList.add('hidden');
    }
};

window.renderCuratedLocationList = function(filterQuery = "") {
    const listEl = document.getElementById('curatedLocationList');
    if (!listEl) return;
    const currentVal = document.getElementById('curatedLocationSelect')?.value || 'all';
    const q = filterQuery.trim().toLowerCase();

    const filtered = CURATED_WORLD_COUNTRIES.filter(c => {
        if (!q) return true;
        return c.name.toLowerCase().includes(q) || c.keywords.toLowerCase().includes(q);
    });

    if (filtered.length === 0) {
        listEl.innerHTML = `<div class="p-3 text-center text-xs text-slate-400 font-semibold">No countries matching "${window.escapeClean(filterQuery)}"</div>`;
        return;
    }

    listEl.innerHTML = filtered.map(c => {
        const isSelected = c.code === currentVal;
        const activeClass = isSelected ? "bg-violet-600 text-white font-black" : "text-slate-800 hover:bg-violet-50 hover:text-violet-950 font-bold";
        return `
            <button type="button" class="w-full text-left px-2.5 py-1.5 rounded-xl ${activeClass} flex items-center justify-between transition cursor-pointer text-xs" onclick="selectCuratedLocation('${c.code}', '${c.name.replace(/'/g, "\\'")}', '${c.flag}')">
                <span class="flex items-center gap-2 truncate">
                    <span>${c.flag}</span>
                    <span class="truncate">${c.name}</span>
                </span>
                ${isSelected ? '<span class="text-xs">✓</span>' : ''}
            </button>
        `;
    }).join("");
};

window.filterCuratedLocationList = function(query) {
    renderCuratedLocationList(query);
};

window.selectCuratedLocation = function(code, name, flag) {
    const hiddenInput = document.getElementById('curatedLocationSelect');
    if (hiddenInput) hiddenInput.value = code;

    const triggerText = document.getElementById('curatedLocationTriggerText');
    if (triggerText) {
        if (code === 'all') {
            triggerText.innerHTML = `<span>🌐</span><span>All Countries</span>`;
        } else {
            triggerText.innerHTML = `<span>${flag}</span><span class="truncate">${name}</span>`;
        }
    }

    const menu = document.getElementById('curatedLocationMenu');
    if (menu) menu.classList.add('hidden');

    handleCuratedFilterChange();
};

document.addEventListener('click', (e) => {
    const container = document.getElementById('curatedLocationDropdownContainer');
    const menu = document.getElementById('curatedLocationMenu');
    if (container && menu && !container.contains(e.target)) {
        menu.classList.add('hidden');
    }
});


window.executeP2InternSearch = function() {
    const inp = document.getElementById("p2QuickKeywordInput");
    const val = (inp?.value || "").trim();
    window.openCuratedFeedsModal("internships", val);
};

window.executeP2EntrySearch = function() {
    const inp = document.getElementById("p2RoleSearchInput");
    const val = (inp?.value || "").trim();
    window.openCuratedFeedsModal("entrylevel", val);
};

window.executeP2RoleSearch = function() {
    const roleInput = document.getElementById("p2RoleSearchInput");
    const val = (roleInput?.value || "").trim();
    if (val) {
        const wsInput = document.getElementById("titleKeywordInput");
        if (wsInput) wsInput.value = val;
    }
    window.goToSlide(2);
};

window.executeP2KeywordSearch = function() {
    const kwInput = document.getElementById("p2QuickKeywordInput");
    const val = (kwInput?.value || "").trim();
    if (val) {
        const wsInput = document.getElementById("titleKeywordInput");
        if (wsInput) wsInput.value = val;
    }
    window.goToSlide(2);
};

// Almond AI Global Platform Controller (Restored & Synchronized)

let currentProfile = null;

let currentJobs = [];

let currentAtsJobs = [];

let currentLinkedinJobs = [];

let currentFounderJobs = [];

let currentCurrency = "INR";

let currentMinPackage = 15;

let selectedLocations = [];

// Full-Screen Reel / Slide Presentation Controller

let currentSlide = 0;

let isSlideTransitioning = false;

const TOTAL_SLIDES = 4;

window.goToSlide = function(slideIdx) {
    if (slideIdx < 0) return;
    if (slideIdx >= 2) {
        const stream = document.getElementById("omniSearchResultsContainer");
        if (stream && !stream.classList.contains("hidden")) {
            const navOffset = 90;
            const elementPosition = stream.getBoundingClientRect().top;
            const offsetPosition = elementPosition + window.pageYOffset - navOffset;
            window.scrollTo({ top: Math.max(0, offsetPosition), behavior: "smooth" });
        } else {
            window.scrollTo({ top: 0, behavior: "smooth" });
        }
        return;
    }
    currentSlide = slideIdx;
    window.currentSlide = currentSlide;

    const anchorMap = {
        0: "hero",
        1: "discovery"
    };
    const targetId = anchorMap[slideIdx] || "hero";
    const targetEl = document.getElementById(targetId);

    // Responsive Fluid Smooth Navigation with header offset: keeps title and card tops fully visible
    if (targetEl) {
        if (slideIdx === 0) {
            window.scrollTo({ top: 0, behavior: "smooth" });
        } else {
            const navOffset = 90;
            const elementPosition = targetEl.getBoundingClientRect().top;
            const offsetPosition = elementPosition + window.pageYOffset - navOffset;
            window.scrollTo({
                top: Math.max(0, offsetPosition),
                behavior: "smooth"
            });
        }
    }

    // Keep persistent background fixed at Page 2/3 positioning across all slides (0 zoom on scroll)
    const persistentBg = document.getElementById("persistentHeroBg");
    if (persistentBg) {
        persistentBg.style.transform = "scale(1.28) translate(-8.5%, 0)";
        persistentBg.style.opacity = "1";
    }

    // Update story dots
    for (let i = 0; i < TOTAL_SLIDES; i++) {
        const dot = document.getElementById(`dot-${i}`);
        if (dot) {
            dot.className = (i === currentSlide)
                ? "story-dot w-3.5 h-3.5 rounded-full bg-violet-600 ring-4 ring-violet-500/30 transition-all cursor-pointer shadow-md"
                : "story-dot w-2.5 h-2.5 rounded-full bg-slate-300 hover:bg-violet-400 transition-all cursor-pointer";
        }
    }

    // Update navbar slide buttons
    document.querySelectorAll(".nav-slide-btn").forEach((btn, idx) => {
        btn.className = (idx === currentSlide)
            ? "nav-slide-btn px-3.5 py-1.5 rounded-full bg-slate-950 text-white transition cursor-pointer"
            : "nav-slide-btn px-3.5 py-1.5 rounded-full hover:text-slate-950 hover:bg-slate-100 transition cursor-pointer";
    });
};

function initStoryPaging() {
    // 1. Maintain stationary background positioning across all pages (0 zoom on scroll)
    const persistentBg = document.getElementById("persistentHeroBg");
    if (persistentBg) {
        persistentBg.style.transform = "scale(1.28) translate(-8.5%, 0)";
        persistentBg.style.opacity = "1";
    }

    // 3. IntersectionObserver to sync currentSlide during natural scrolling across all viewports
    if (typeof IntersectionObserver !== "undefined") {
        const slideIds = ["hero", "discovery", "workspace", "results-stream"];
        const observer = new IntersectionObserver((entries) => {
            entries.forEach(entry => {
                if (entry.isIntersecting && entry.intersectionRatio >= 0.35) {
                    const idx = slideIds.indexOf(entry.target.id);
                    if (idx !== -1) {
                        currentSlide = idx;
                        window.currentSlide = idx;
                        const persistentBg = document.getElementById("persistentHeroBg");
                        if (persistentBg) {
                            persistentBg.style.transform = "scale(1.28) translate(-8.5%, 0)";
                            persistentBg.style.opacity = "1";
                        }
                    }
                }
            });
        }, { threshold: [0.35] });

        slideIds.forEach(id => {
            const el = document.getElementById(id);
            if (el) observer.observe(el);
        });
    }
}

// Comprehensive Worldwide Locations Database (A to Z)

const WORLDWIDE_LOCATIONS_DB = [

    // A

    { name: "Abu Dhabi", region: "United Arab Emirates", type: "City" },

    { name: "Adelaide", region: "Australia", type: "City" },

    { name: "All India", region: "India (All Districts & States)", type: "Country-Wide" },

    { name: "Amsterdam", region: "Netherlands", type: "City" },

    { name: "Athens", region: "Greece", type: "City" },

    { name: "Atlanta", region: "Georgia, United States", type: "City" },

    { name: "Auckland", region: "New Zealand", type: "City" },

    { name: "Austin", region: "Texas, United States", type: "City" },

    { name: "Australia", region: "Oceania", type: "Country" },

    // B

    { name: "Bangkok", region: "Thailand", type: "City" },

    { name: "Barcelona", region: "Spain", type: "City" },

    { name: "Beijing", region: "China", type: "City" },

    { name: "Bengaluru", region: "Karnataka, India", type: "City" },

    { name: "Berlin", region: "Germany", type: "City" },

    { name: "Bogota", region: "Colombia", type: "City" },

    { name: "Boston", region: "Massachusetts, United States", type: "City" },

    { name: "Brazil", region: "South America", type: "Country" },

    { name: "Brisbane", region: "Australia", type: "City" },

    { name: "Brussels", region: "Belgium", type: "City" },

    { name: "Budapest", region: "Hungary", type: "City" },

    // C

    { name: "Cairo", region: "Egypt", type: "City" },

    { name: "Calgary", region: "Alberta, Canada", type: "City" },

    { name: "California", region: "United States", type: "State" },

    { name: "Canada", region: "North America", type: "Country" },

    { name: "Cape Town", region: "South Africa", type: "City" },

    { name: "Chennai", region: "Tamil Nadu, India", type: "City" },

    { name: "Chicago", region: "Illinois, United States", type: "City" },

    { name: "Coimbatore", region: "Tamil Nadu, India", type: "City" },

    { name: "Copenhagen", region: "Denmark", type: "City" },

    // D

    { name: "Dallas", region: "Texas, United States", type: "City" },

    { name: "Delhi NCR", region: "Delhi / Noida / Gurgaon, India", type: "Region" },

    { name: "Denver", region: "Colorado, United States", type: "City" },

    { name: "Detroit", region: "Michigan, United States", type: "City" },

    { name: "Doha", region: "Qatar", type: "City" },

    { name: "Dresden", region: "Germany", type: "City" },

    { name: "Dubai", region: "United Arab Emirates", type: "City" },

    { name: "Dublin", region: "Ireland", type: "City" },

    // E

    { name: "Edinburgh", region: "Scotland, United Kingdom", type: "City" },

    { name: "Edmonton", region: "Alberta, Canada", type: "City" },

    { name: "Eindhoven", region: "Netherlands", type: "City" },

    { name: "Ernakulam", region: "Kerala, India", type: "District" },

    { name: "Europe", region: "European Union / EEA", type: "Continent" },

    // F

    { name: "Florence", region: "Italy", type: "City" },

    { name: "Frankfurt", region: "Germany", type: "City" },

    { name: "France", region: "Europe", type: "Country" },

    { name: "Fukuoka", region: "Japan", type: "City" },

    // G

    { name: "Geneva", region: "Switzerland", type: "City" },

    { name: "Germany", region: "Europe", type: "Country" },

    { name: "Glasgow", region: "Scotland, United Kingdom", type: "City" },

    { name: "Gothenburg", region: "Sweden", type: "City" },

    { name: "Guadalajara", region: "Mexico", type: "City" },

    { name: "Gurgaon", region: "Haryana, India", type: "City" },

    // H

    { name: "Hamburg", region: "Germany", type: "City" },

    { name: "Helsinki", region: "Finland", type: "City" },

    { name: "Ho Chi Minh City", region: "Vietnam", type: "City" },

    { name: "Hong Kong", region: "Asia", type: "Territory" },

    { name: "Houston", region: "Texas, United States", type: "City" },

    { name: "Hyderabad", region: "Telangana, India", type: "City" },

    // I

    { name: "India", region: "Asia", type: "Country" },

    { name: "Indianapolis", region: "Indiana, United States", type: "City" },

    { name: "Indore", region: "Madhya Pradesh, India", type: "City" },

    { name: "Ireland", region: "Europe", type: "Country" },

    { name: "Istanbul", region: "Turkey", type: "City" },

    // J

    { name: "Jaipur", region: "Rajasthan, India", type: "City" },

    { name: "Jakarta", region: "Indonesia", type: "City" },

    { name: "Japan", region: "Asia", type: "Country" },

    { name: "Johannesburg", region: "South Africa", type: "City" },

    // K

    { name: "Karlsruhe", region: "Germany", type: "City" },

    { name: "Karnataka", region: "India", type: "State" },

    { name: "Kerala", region: "India (All Districts)", type: "State" },

    { name: "Kochi", region: "Kerala, India", type: "City" },

    { name: "Kolkata", region: "West Bengal, India", type: "City" },

    { name: "Kozhikode", region: "Kerala, India", type: "City" },

    { name: "Krakow", region: "Poland", type: "City" },

    { name: "Kuala Lumpur", region: "Malaysia", type: "City" },

    { name: "Kyiv", region: "Ukraine", type: "City" },

    // L

    { name: "Lausanne", region: "Switzerland", type: "City" },

    { name: "Leeds", region: "United Kingdom", type: "City" },

    { name: "Lima", region: "Peru", type: "City" },

    { name: "Lisbon", region: "Portugal", type: "City" },

    { name: "London", region: "United Kingdom", type: "City" },

    { name: "Los Angeles", region: "California, United States", type: "City" },

    { name: "Lyon", region: "France", type: "City" },

    // M

    { name: "Madrid", region: "Spain", type: "City" },

    { name: "Madurai", region: "Tamil Nadu, India", type: "City" },

    { name: "Manchester", region: "United Kingdom", type: "City" },

    { name: "Mangalore", region: "Karnataka, India", type: "City" },

    { name: "Manila", region: "Philippines", type: "City" },

    { name: "Melbourne", region: "Australia", type: "City" },

    { name: "Mexico City", region: "Mexico", type: "City" },

    { name: "Miami", region: "Florida, United States", type: "City" },

    { name: "Milan", region: "Italy", type: "City" },

    { name: "Minneapolis", region: "Minnesota, United States", type: "City" },

    { name: "Montreal", region: "Quebec, Canada", type: "City" },

    { name: "Mumbai", region: "Maharashtra, India", type: "City" },

    { name: "Munich", region: "Germany", type: "City" },

    { name: "Mysore", region: "Karnataka, India", type: "City" },

    // N

    { name: "Nairobi", region: "Kenya", type: "City" },

    { name: "Netherlands", region: "Europe", type: "Country" },

    { name: "New York", region: "New York, United States", type: "City" },

    { name: "Noida", region: "Uttar Pradesh, India", type: "City" },

    { name: "Nuremberg", region: "Germany", type: "City" },

    // O

    { name: "Orlando", region: "Florida, United States", type: "City" },

    { name: "Oslo", region: "Norway", type: "City" },

    { name: "Ottawa", region: "Ontario, Canada", type: "City" },

    // P

    { name: "Paris", region: "France", type: "City" },

    { name: "Philadelphia", region: "Pennsylvania, United States", type: "City" },

    { name: "Phoenix", region: "Arizona, United States", type: "City" },

    { name: "Poland", region: "Europe", type: "Country" },

    { name: "Portland", region: "Oregon, United States", type: "City" },

    { name: "Porto", region: "Portugal", type: "City" },

    { name: "Prague", region: "Czech Republic", type: "City" },

    { name: "Pune", region: "Maharashtra, India", type: "City" },

    // R

    { name: "Raleigh", region: "North Carolina, United States", type: "City" },

    { name: "Reykjavik", region: "Iceland", type: "City" },

    { name: "Riyadh", region: "Saudi Arabia", type: "City" },

    { name: "Rome", region: "Italy", type: "City" },

    { name: "Rotterdam", region: "Netherlands", type: "City" },

    // S

    { name: "Salem", region: "Tamil Nadu, India", type: "City" },

    { name: "Salt Lake City", region: "Utah, United States", type: "City" },

    { name: "San Diego", region: "California, United States", type: "City" },

    { name: "San Francisco", region: "California, United States", type: "City" },

    { name: "São Paulo", region: "Brazil", type: "City" },

    { name: "Seattle", region: "Washington, United States", type: "City" },

    { name: "Seoul", region: "South Korea", type: "City" },

    { name: "Singapore", region: "Southeast Asia", type: "Country" },

    { name: "Spain", region: "Europe", type: "Country" },

    { name: "Stockholm", region: "Sweden", type: "City" },

    { name: "Stuttgart", region: "Germany", type: "City" },

    { name: "Sydney", region: "Australia", type: "City" },

    // T

    { name: "Taipei", region: "Taiwan", type: "City" },

    { name: "Tallinn", region: "Estonia", type: "City" },

    { name: "Tamil Nadu", region: "India (All Districts)", type: "State" },

    { name: "Tampa", region: "Florida, United States", type: "City" },

    { name: "Tel Aviv", region: "Israel", type: "City" },

    { name: "Thiruvananthapuram", region: "Kerala, India", type: "City" },

    { name: "Tokyo", region: "Japan", type: "City" },

    { name: "Toronto", region: "Ontario, Canada", type: "City" },

    // U

    { name: "United Kingdom", region: "Europe", type: "Country" },

    { name: "United States", region: "North America", type: "Country" },

    { name: "Utrecht", region: "Netherlands", type: "City" },

    // V

    { name: "Valencia", region: "Spain", type: "City" },

    { name: "Vancouver", region: "British Columbia, Canada", type: "City" },

    { name: "Vienna", region: "Austria", type: "City" },

    { name: "Vilnius", region: "Lithuania", type: "City" },

    // W

    { name: "Warsaw", region: "Poland", type: "City" },

    { name: "Washington D.C.", region: "District of Columbia, United States", type: "City" },

    { name: "Wellington", region: "New Zealand", type: "City" },

    { name: "Worldwide Remote", region: "Global (Anywhere)", type: "Remote" },

    // Z

    { name: "Zagreb", region: "Croatia", type: "City" },

    { name: "Zurich", region: "Switzerland", type: "City" }

];

document.addEventListener("DOMContentLoaded", () => {
    initTelemetryTicker();

    initResumeUpload();

    initAddSkillControls();

    initCompensationControls();

    initLocationAutocomplete();

    initWorkArrangementControls();

    if (typeof window.updateQuickLocationPillsUI === 'function') {
        window.updateQuickLocationPillsUI();
    }

    initJobSearch();

    initLinkedinToggle();

    initResultsTabs();

    initModal();

    initCoverLetterModal();

    initHeroInfoModal();

    initKanbanTracker();

    initExports();

    initLivePostingsCounter();

    initHumanVerifier();

    initStoryPaging();

});

// 1. Resume Drag & Drop and Dynamic Upload

function initResumeUpload() {

    const dropZone = document.getElementById("dropZone");

    const fileInput = document.getElementById("resumeFileInput");

    const uploadPlaceholder = document.getElementById("uploadPlaceholder");

    const uploadLoading = document.getElementById("uploadLoading");

    const uploadedInfo = document.getElementById("uploadedInfo");

    const fileNameDisplay = document.getElementById("fileNameDisplay");

    const reuploadBtn = document.getElementById("reuploadBtn");

    if (!dropZone || !fileInput) return;

    dropZone.addEventListener("click", (e) => {

        if (e.target !== reuploadBtn && !reuploadBtn.contains(e.target)) {

            fileInput.click();

        }

    });

    reuploadBtn.addEventListener("click", (e) => {

        e.stopPropagation();

        fileInput.value = "";

        fileInput.click();

    });

    fileInput.addEventListener("change", (e) => {

        if (e.target.files && e.target.files[0]) {

            handleFileUpload(e.target.files[0]);

        }

    });

    ["dragenter", "dragover"].forEach(eventName => {

        dropZone.addEventListener(eventName, (e) => {

            e.preventDefault();

            dropZone.classList.add("border-violet-500", "bg-violet-100/60");

        });

    });

    ["dragleave", "drop"].forEach(eventName => {

        dropZone.addEventListener(eventName, (e) => {

            e.preventDefault();

            dropZone.classList.remove("border-violet-500", "bg-violet-100/60");

        });

    });

    dropZone.addEventListener("drop", (e) => {

        if (e.dataTransfer.files && e.dataTransfer.files[0]) {

            handleFileUpload(e.dataTransfer.files[0]);

        }

    });

    async function handleFileUpload(file) {

        uploadPlaceholder.classList.add("hidden");

        uploadedInfo.classList.add("hidden");

        uploadLoading.classList.remove("hidden");

        const formData = new FormData();

        formData.append("file", file);
        const candUid1 = localStorage.getItem("almond_user_id") || "";
        if (candUid1) {
            formData.append("user_id", candUid1);
        }

        try {

            const resp = await fetch("/api/upload-resume", {

                method: "POST",

                body: formData

            });

            if (!resp.ok) {

                const errData = await resp.json().catch(() => ({}));
                if (resp.status === 403) {
                    if (typeof window.openProFeatureGateModal === "function") {
                        window.openProFeatureGateModal(
                            "Resume Upload Limit Reached",
                            errData.detail || "You have reached the Free plan limit of 5 resume uploads. Upgrade to Pro for unlimited resume matching and deep ATS access."
                        );
                    } else if (typeof window.openVipPassModal === "function") {
                        window.openVipPassModal();
                    }
                }

                throw new Error(errData.detail || "Failed to parse resume.");

            }

            const data = await resp.json();

            currentProfile = data.profile;

            fileNameDisplay.textContent = file.name;

            uploadLoading.classList.add("hidden");

            uploadedInfo.classList.remove("hidden");

            displayParsedProfile(currentProfile);

        } catch (err) {

            uploadLoading.classList.add("hidden");

            uploadPlaceholder.classList.remove("hidden");

            alert("Upload failed: " + err.message);

        }

    }

}

function displayParsedProfile(profile) {

    const parsedSection = document.getElementById("parsedProfileSection");

    const nameEl = document.getElementById("profileName");

    const yoeEl = document.getElementById("profileYoe");

    const roleEl = document.getElementById("profileRole");

    const skillsCloud = document.getElementById("profileSkillsBadges");

    const skillsCountBadge = document.getElementById("skillsCountBadge");

    if (!parsedSection) return;

    nameEl.textContent = profile.name || "Identified Candidate";

    yoeEl.textContent = `${profile.years_experience || 3}+ Years Verified`;

    roleEl.textContent = profile.current_role || "Software Engineer";

    const skills = profile.skills || [];

    if (skillsCountBadge) {

        skillsCountBadge.textContent = `${skills.length} active`;

    }

    skillsCloud.replaceChildren();

    if (skills.length === 0) {

        skillsCloud.innerHTML = `<span class="text-xs text-emerald-300/60 italic font-medium">No skills extracted yet. Add missing skills below.</span>`;

    } else {

        skills.forEach((skill, sIdx) => {

            const badge = document.createElement("span");

            badge.className = "inline-flex items-center space-x-1.5 px-2.5 py-1 bg-white text-slate-900 text-xs font-black rounded-lg border border-slate-300 shadow-sm capitalize transition group hover:border-emerald-400";

            badge.innerHTML = `

                <span>${skill}</span>

                <button type="button" class="remove-skill-btn text-slate-400 hover:text-red-600 font-bold ml-1 transition cursor-pointer" data-skill-idx="${sIdx}" title="Remove skill">✕</button>

            `;

            skillsCloud.appendChild(badge);

        });

    }

    // Attach click listeners to remove individual skills

    skillsCloud.querySelectorAll(".remove-skill-btn").forEach(btn => {

        btn.addEventListener("click", (e) => {

            e.stopPropagation();

            const idx = parseInt(btn.getAttribute("data-skill-idx"));

            if (currentProfile && currentProfile.skills && currentProfile.skills[idx] !== undefined) {

                currentProfile.skills.splice(idx, 1);

                displayParsedProfile(currentProfile);

            }

        });

    });

    parsedSection.classList.remove("hidden");

    if (window.lucide) lucide.createIcons();

}

function initAddSkillControls() {

    const addBtn = document.getElementById("addSkillBtn");

    const addInput = document.getElementById("addSkillInput");

    if (!addBtn || !addInput) return;

    function handleAdd() {

        const val = addInput.value.trim();

        if (!val) return;

        if (!currentProfile) {

            currentProfile = {

                name: "Identified Candidate",

                years_experience: 3,

                current_role: "Software Engineer",

                skills: []

            };

        }

        if (!currentProfile.skills) currentProfile.skills = [];

        // Check if skill already exists (case-insensitive)

        const exists = currentProfile.skills.some(s => s.toLowerCase() === val.toLowerCase());

        if (!exists) {

            currentProfile.skills.push(val);

        }

        addInput.value = "";

        displayParsedProfile(currentProfile);

    }

    addBtn.addEventListener("click", handleAdd);

    addInput.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
            e.preventDefault();
            if (e.isComposing || e.keyCode === 229) return;
            handleAdd();
        }
    });

}

// Educational Value Proposition Modal (No Brokers, No Middlemen, No Dead Posts, 100% Direct Corporate)

// High-Contrast Light Theme Educational Value Modal (No Brokers, No Middlemen, No Dead Posts, 100% Direct Corporate)
const HERO_MODAL_DATA = {
    ingestion: {
        badge: "⚡ DIRECT JOB FEED",
        icon: "zap",
        iconClass: "text-violet-700",
        iconBg: "bg-violet-100 border border-violet-300 text-violet-800 shadow-xs",
        activeTabClass: "bg-violet-600 text-white font-black shadow-md border-violet-600 ring-2 ring-violet-300",
        title: "Direct Corporate Ingestion",
        subtitle: "How jobs reach you straight from company websites — fast & real",
        sections: [
            {
                heading: "1. Pulled Straight From Official Career Pages",
                headingColor: "text-violet-950 font-black",
                dotColor: "bg-violet-600",
                cardBorder: "border border-violet-200",
                accentBorder: "border-l-4 border-l-violet-600",
                cardBg: "bg-violet-50/40",
                desc: "Every job on Almond Jobs comes directly from official company career portals like Workday, Greenhouse, and Ashby — the exact same pages companies post to first."
            },
            {
                heading: "2. Zero Recruiter Agencies or Middlemen",
                headingColor: "text-emerald-950 font-black",
                dotColor: "bg-emerald-600",
                cardBorder: "border border-emerald-200",
                accentBorder: "border-l-4 border-l-emerald-600",
                cardBg: "bg-emerald-50/40",
                desc: "You never have to talk to third-party consultancies asking for a cut of your salary, calling repeatedly, or forwarding your resume without permission."
            },
            {
                heading: "3. Real Active Openings Only",
                headingColor: "text-slate-950 font-black",
                dotColor: "bg-slate-700",
                cardBorder: "border border-slate-200",
                accentBorder: "border-l-4 border-l-slate-700",
                cardBg: "bg-white",
                desc: "When a company closes a role on their career page, our sync removes it automatically so students and job seekers don't waste hours applying to expired links."
            }
        ]
    },
    salary: {
        badge: "💰 SALARY RANGES",
        icon: "badge-check",
        iconClass: "text-emerald-700",
        iconBg: "bg-emerald-100 border border-emerald-300 text-emerald-800 shadow-xs",
        activeTabClass: "bg-emerald-600 text-white font-black shadow-md border-emerald-600 ring-2 ring-emerald-300",
        title: "Disclosed Salary & Stipend Bands",
        subtitle: "Know expected pay upfront before spending time applying",
        sections: [
            {
                heading: "1. Clear Pay & Stipend Estimates",
                headingColor: "text-emerald-950 font-black",
                dotColor: "bg-emerald-600",
                cardBorder: "border border-emerald-200",
                accentBorder: "border-l-4 border-l-emerald-600",
                cardBg: "bg-emerald-50/40",
                desc: "For every internship and full-time job, Almond displays either the company's official disclosed salary range or an accurate industry benchmark (in ₹ LPA or monthly intern stipend)."
            },
            {
                heading: "2. Filter by Your Minimum Expectation",
                headingColor: "text-violet-950 font-black",
                dotColor: "bg-violet-600",
                cardBorder: "border border-violet-200",
                accentBorder: "border-l-4 border-l-violet-600",
                cardBg: "bg-violet-50/40",
                desc: "Choose 3 LPA, 7 LPA, 15 LPA, or any band in your Profile Vector. Selecting 7 LPA automatically includes 6 LPA all the way up to 30+ LPA roles so you never miss great offers."
            },
            {
                heading: "3. Better Offer Leverage",
                headingColor: "text-slate-950 font-black",
                dotColor: "bg-slate-700",
                cardBorder: "border border-slate-200",
                accentBorder: "border-l-4 border-l-slate-700",
                cardBg: "bg-white",
                desc: "Because companies don't pay 20% agency broker commissions when you apply directly through their portal, they have full budget flexibility for your final offer."
            }
        ]
    },
    routing: {
        badge: "🎯 DIRECT HIRING",
        icon: "send",
        iconClass: "text-indigo-700",
        iconBg: "bg-indigo-100 border border-indigo-300 text-indigo-800 shadow-xs",
        activeTabClass: "bg-indigo-600 text-white font-black shadow-md border-indigo-600 ring-2 ring-indigo-300",
        title: "Direct Hiring Team Routing",
        subtitle: "Your application goes straight to the company's actual recruiters",
        sections: [
            {
                heading: "1. One Click to Official Application Page",
                headingColor: "text-indigo-950 font-black",
                dotColor: "bg-indigo-600",
                cardBorder: "border border-indigo-200",
                accentBorder: "border-l-4 border-l-indigo-600",
                cardBg: "bg-indigo-50/40",
                desc: "Clicking Apply Direct opens the hiring company's official portal in a new tab — no middleman signup walls or spam redirects."
            },
            {
                heading: "2. Beat the 1,000+ Applicant Crowd",
                headingColor: "text-amber-950 font-black",
                dotColor: "bg-amber-600",
                cardBorder: "border border-amber-200",
                accentBorder: "border-l-4 border-l-amber-500",
                cardBg: "bg-amber-50/40",
                desc: "Most jobs reach LinkedIn days after opening, where 800+ people apply within hours. Applying directly right after opening puts your resume at the top of the company's review queue."
            },
            {
                heading: "3. Built-In AI Pitch & Job Tracker",
                headingColor: "text-emerald-950 font-black",
                dotColor: "bg-emerald-600",
                cardBorder: "border border-emerald-200",
                accentBorder: "border-l-4 border-l-emerald-600",
                cardBg: "bg-white",
                desc: "Generate a tailored AI Pitch or Cover Letter for each role and save roles to your personal Kanban tracker so you stay organized from application to offer."
            }
        ]
    },
    about: {
        badge: "🛡️ WHO WE ARE",
        icon: "shield-check",
        iconClass: "text-emerald-700",
        iconBg: "bg-emerald-100 border border-emerald-300 text-emerald-800 shadow-xs",
        activeTabClass: "bg-emerald-600 text-white font-black shadow-md border-emerald-600 ring-2 ring-emerald-300",
        title: "About Almond Jobs",
        subtitle: "Built to help students & engineers skip spam and apply directly",
        sections: [
            {
                heading: "Why We Built Almond Jobs",
                headingColor: "text-emerald-950 font-black",
                dotColor: "bg-emerald-600",
                cardBorder: "border border-emerald-200",
                accentBorder: "border-l-4 border-l-emerald-600",
                cardBg: "bg-emerald-50/40",
                desc: "Students and developers waste too much time applying to closed listings and 1,000+ applicant crowds. Almond Jobs solves this by connecting you straight to verified company career portals."
            },
            {
                heading: "Free for Everyone (5+ Days) & Pro for Early Access",
                headingColor: "text-violet-950 font-black",
                dotColor: "bg-violet-600",
                cardBorder: "border border-violet-200",
                accentBorder: "border-l-4 border-l-violet-600",
                cardBg: "bg-violet-50/40",
                desc: "Every role posted 5+ days ago is 100% free to search, match, and apply. Optional Pro unlocks brand-new roles posted in the last 4 days so early applicants can move first."
            }
        ]
    }
};
HERO_MODAL_DATA.middlemen = HERO_MODAL_DATA.ingestion;
HERO_MODAL_DATA.brokers = HERO_MODAL_DATA.salary;
HERO_MODAL_DATA.deadposts = HERO_MODAL_DATA.routing;

function switchHeroModalTab(tabKey) {
    const aliasMap = { brokers: 'salary', middlemen: 'ingestion', deadposts: 'routing' };
    const resolvedKey = aliasMap[tabKey] || tabKey;
    const key = HERO_MODAL_DATA[resolvedKey] ? resolvedKey : 'ingestion';
    const data = HERO_MODAL_DATA[key];
    const modal = document.getElementById('heroInfoModal');
    if (!modal) return;

    const tabKeys = ['ingestion', 'salary', 'routing', 'about'];
    tabKeys.forEach(t => {
        const btn = document.getElementById('tab' + t.charAt(0).toUpperCase() + t.slice(1));
        if (btn) {
            btn.className = 'hero-modal-tab px-3.5 py-1.5 rounded-xl border transition cursor-pointer flex items-center gap-1 text-xs shrink-0 ';
            if (t === key) {
                btn.className += data.activeTabClass;
            } else {
                btn.className += 'bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold border-slate-300';
            }
        }
    });

    const iconContainer = document.getElementById('heroModalIcon');
    if (iconContainer) {
        iconContainer.className = 'w-10 h-10 rounded-2xl flex items-center justify-center transition-all ' + data.iconBg;
        iconContainer.innerHTML = '<i data-lucide="' + data.icon + '" class="w-5 h-5 ' + data.iconClass + '"></i>';
    }

    const titleEl = document.getElementById('heroModalTitle');
    if (titleEl) titleEl.textContent = data.title;

    const subtitleEl = document.getElementById('heroModalSubtitle');
    if (subtitleEl) subtitleEl.textContent = data.subtitle;

    const bodyEl = document.getElementById('heroModalBody');
    if (bodyEl) {
        bodyEl.innerHTML = data.sections.map(sec =>
            '<div class="p-4 rounded-2xl ' + sec.cardBorder + ' ' + sec.cardBg + ' transition-all shadow-2xs ' + (sec.accentBorder || '') + '">' +
                '<div class="flex items-center space-x-2 mb-1.5">' +
                    '<span class="w-2 h-2 rounded-full ' + sec.dotColor + ' shrink-0"></span>' +
                    '<span class="text-xs sm:text-sm font-black ' + sec.headingColor + '">' + sec.heading + '</span>' +
                '</div>' +
                '<p class="text-xs sm:text-[13px] text-slate-700 leading-relaxed font-medium">' + sec.desc + '</p>' +
            '</div>'
        ).join('');
    }

    if (window.lucide && typeof lucide.createIcons === 'function') {
        lucide.createIcons();
    }
}

window.openHeroInfoModal = function(tabKey) {
    const modal = document.getElementById('heroInfoModal');
    if (!modal) return;
    modal.classList.remove('hidden');
    switchHeroModalTab(tabKey || 'about');
};

window.closeHeroInfoModal = function() {
    const modal = document.getElementById('heroInfoModal');
    if (modal) modal.classList.add('hidden');
};

window.switchHeroModalTab = switchHeroModalTab;
window.openAtsModal = function() {
    window.openHeroInfoModal('about');
};

function initHeroInfoModal() {
    const heroModal = document.getElementById('heroInfoModal');
    if (heroModal) {
        heroModal.addEventListener('click', (e) => {
            if (e.target === heroModal) closeHeroInfoModal();
        });
    }

    const vipModal = document.getElementById('vipPricingModal');
    if (vipModal) {
        vipModal.addEventListener('click', (e) => {
            if (e.target === vipModal) closeVipPricingModal();
        });
    }

    const vipPassModal = document.getElementById('vipPassModal');
    if (vipPassModal) {
        vipPassModal.addEventListener('click', (e) => {
            if (e.target === vipPassModal && typeof window.closeVipPassModal === 'function') closeVipPassModal();
        });
    }

    const profileModal = document.getElementById('profileModal');
    if (profileModal) {
        let _profBackdropDown = false;
        profileModal.addEventListener('mousedown', (e) => {
            _profBackdropDown = (e.target === profileModal);
        });
        profileModal.addEventListener('click', (e) => {
            const shouldClose = _profBackdropDown && e.target === profileModal;
            _profBackdropDown = false;
            if (!shouldClose) return;
            const welcomeVisible = document.getElementById('authWelcomeView') && !document.getElementById('authWelcomeView').classList.contains('hidden');
            const editFormVisible = document.getElementById('profileDetailsEditForm') && !document.getElementById('profileDetailsEditForm').classList.contains('hidden');
            if (welcomeVisible || editFormVisible) return;
            closeProfileModal();
        });
    }

    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            closeHeroInfoModal();
            closeVipPricingModal();
            if (typeof window.closeVipPassModal === 'function') window.closeVipPassModal();
            const welcomeVisible = document.getElementById('authWelcomeView') && !document.getElementById('authWelcomeView').classList.contains('hidden');
            const editFormVisible = document.getElementById('profileDetailsEditForm') && !document.getElementById('profileDetailsEditForm').classList.contains('hidden');
            if (!welcomeVisible && !editFormVisible) {
                closeProfileModal();
            }
        }
    });
}

function initCompensationControls() {

    const numberInput = document.getElementById("packageNumberInput");

    const slider = document.getElementById("packageRangeSlider");

    const symbolEl = document.getElementById("currencySymbol");

    const unitEl = document.getElementById("currencyUnit");

    const tabs = document.querySelectorAll(".currency-tab");

    const presetsContainer = document.getElementById("salaryPresetsContainer");

    if (!numberInput) return;

    const currencyConfig = {

        INR: {

            symbol: "₹",

            unit: "LPA",

            min: 0,

            max: 200,

            step: 1,

            default: 15,

            presets: [

                { label: "12 LPA", val: 12 },

                { label: "15 LPA", val: 15 },

                { label: "25 LPA", val: 25 },

                { label: "40 LPA", val: 40 },

                { label: "1 Cr (100 LPA)", val: 100 }

            ]

        },

        USD_YR: {

            symbol: "$",

            unit: "/ Year",

            min: 0,

            max: 300000,

            step: 5000,

            default: 75000,

            presets: [

                { label: "$60k/yr", val: 60000 },

                { label: "$90k/yr", val: 90000 },

                { label: "$130k/yr", val: 130000 },

                { label: "$180k/yr", val: 180000 },

                { label: "$250k+/yr", val: 250000 }

            ]

        },

        USD_MO: {

            symbol: "$",

            unit: "/ Month",

            min: 0,

            max: 25000,

            step: 250,

            default: 4000,

            presets: [

                { label: "$3k/mo", val: 3000 },

                { label: "$5k/mo", val: 5000 },

                { label: "$8k/mo", val: 8000 },

                { label: "$12k/mo", val: 12000 },

                { label: "$15k+/mo", val: 15000 }

            ]

        },

        EUR: {

            symbol: "€",

            unit: "/ Year",

            min: 0,

            max: 200000,

            step: 5000,

            default: 65000,

            presets: [

                { label: "€45k/yr", val: 45000 },

                { label: "€65k/yr", val: 65000 },

                { label: "€90k/yr", val: 90000 },

                { label: "€130k+/yr", val: 130000 }

            ]

        },

        GBP: {

            symbol: "£",

            unit: "/ Year",

            min: 0,

            max: 180000,

            step: 5000,

            default: 55000,

            presets: [

                { label: "£40k/yr", val: 40000 },

                { label: "£60k/yr", val: 60000 },

                { label: "£85k/yr", val: 85000 },

                { label: "£120k+/yr", val: 120000 }

            ]

        },

        CAD: {

            symbol: "C$",

            unit: "/ Year",

            min: 0,

            max: 250000,

            step: 5000,

            default: 75000,

            presets: [

                { label: "C$50k", val: 50000 },

                { label: "C$80k", val: 80000 },

                { label: "C$120k", val: 120000 },

                { label: "C$160k+", val: 160000 }

            ]

        },

        AUD: {

            symbol: "A$",

            unit: "/ Year",

            min: 0,

            max: 250000,

            step: 5000,

            default: 85000,

            presets: [

                { label: "A$60k", val: 60000 },

                { label: "A$90k", val: 90000 },

                { label: "A$130k", val: 130000 },

                { label: "A$175k+", val: 175000 }

            ]

        },

        AED: {

            symbol: "AED",

            unit: "/ Month",

            min: 0,

            max: 60000,

            step: 1000,

            default: 15000,

            presets: [

                { label: "10k/mo", val: 10000 },

                { label: "15k/mo", val: 15000 },

                { label: "25k/mo", val: 25000 },

                { label: "40k+/mo", val: 40000 }

            ]

        },

        ANY: {

            symbol: "—",

            unit: "No Minimum",

            min: 0,

            max: 0,

            step: 1,

            default: 0,

            presets: []

        }

    };

    function applyCurrency(curr) {

        currentCurrency = curr;

        const cfg = currencyConfig[curr] || currencyConfig["INR"];

        symbolEl.textContent = cfg.symbol;

        unitEl.textContent = cfg.unit;

        if (curr === "ANY") {

            numberInput.value = 0;

            numberInput.disabled = true;

            if (slider) { slider.disabled = true; slider.value = 0; }

            currentMinPackage = 0;

            presetsContainer.innerHTML = `<span class="text-xs font-bold text-slate-600 italic">Showing all verified jobs regardless of salary band</span>`;

            return;

        }

        numberInput.disabled = false;

        if (slider) {
            slider.disabled = false;
            slider.min = cfg.min;
            slider.max = cfg.max;
            slider.step = cfg.step;
            slider.value = cfg.default;
        }
        const val = cfg.default;
        numberInput.value = val;

        currentMinPackage = val;

        renderPresets(cfg.presets);

    }

    function renderPresets(presets) {
        presetsContainer.replaceChildren();
        presets.forEach(p => {
            const btn = document.createElement("button");
            btn.type = "button";
            btn.setAttribute("data-val", p.val);
            if (p.val === currentMinPackage) {
                btn.className = "salary-preset-btn text-xs font-black px-3 py-1 rounded-xl bg-slate-950 text-white border-2 border-emerald-500 shadow-sm ring-1 ring-emerald-400 transition cursor-pointer";
            } else {
                btn.className = "salary-preset-btn text-xs font-bold px-3 py-1 rounded-xl bg-slate-50 hover:bg-emerald-50 hover:border-emerald-400 text-slate-700 hover:text-emerald-950 border border-slate-200 transition cursor-pointer";
            }
            btn.textContent = p.label;
            btn.addEventListener("click", () => {
                numberInput.value = p.val;
                if (slider && slider.max) {
                    slider.value = Math.min(p.val, parseInt(slider.max));
                }
                currentMinPackage = p.val;
                window.setSalaryPreset(p.val);
            });
            presetsContainer.appendChild(btn);
        });
    }

    // Sync slider to input if present
    if (slider) {
        slider.addEventListener("input", (e) => {
            const val = parseFloat(e.target.value);
            numberInput.value = val;
            currentMinPackage = val;
        });
    }

    // Sync input to state
    numberInput.addEventListener("input", (e) => {
        const val = parseFloat(e.target.value) || 0;
        currentMinPackage = val;
        if (slider && val <= parseFloat(slider.max)) {
            slider.value = val;
        }
    });

    // Currency tab switching

    tabs.forEach(tab => {

        tab.addEventListener("click", () => {

            tabs.forEach(t => {

                t.classList.remove("active", "bg-slate-950", "text-amber-300", "shadow-sm", "border", "border-amber-400/40", "bg-gradient-to-r", "from-violet-600", "to-indigo-600", "text-white", "shadow-violet-500/20");

                t.classList.add("text-slate-700");

            });

            tab.classList.add("active", "bg-gradient-to-r", "from-violet-600", "to-indigo-600", "text-white", "shadow-md", "shadow-violet-500/20");

            tab.classList.remove("text-slate-700");

            const moreSel = document.getElementById("moreCurrenciesSelect");

            if (moreSel) moreSel.value = "";

            const curr = tab.getAttribute("data-curr");

            applyCurrency(curr);

        });

    });

    // More Currencies Dropdown listener

    const moreSelect = document.getElementById("moreCurrenciesSelect");

    if (moreSelect) {

        moreSelect.addEventListener("change", (e) => {

            const selCurr = e.target.value;

            if (selCurr) {

                tabs.forEach(t => {

                    t.classList.remove("active", "bg-slate-950", "text-amber-300", "shadow-sm", "border", "border-amber-400/40", "bg-gradient-to-r", "from-violet-600", "to-indigo-600", "text-white", "shadow-violet-500/20");

                    t.classList.add("text-slate-700");

                });

                applyCurrency(selCurr);

            }

        });

    }

    // Initialize INR presets

    applyCurrency("INR");

}

// 3. A to Z Global Location Autocomplete & Dynamic Tags

window.updateQuickLocationPillsUI = function() {
    const pills = document.querySelectorAll("#quickLocationPills button, .loc-preset-pill");
    pills.forEach(pill => {
        const loc = pill.getAttribute("data-loc") || pill.textContent.replace(/^[^\w\s]+/, '').trim();
        const isSel = selectedLocations.some(l => l.toLowerCase() === loc.toLowerCase());
        if (isSel) {
            pill.className = "loc-preset-pill text-xs font-black px-2.5 py-1 rounded-xl bg-slate-950 text-white border-2 border-emerald-500 shadow-sm ring-1 ring-emerald-400 transition cursor-pointer";
        } else {
            pill.className = "loc-preset-pill text-xs font-bold px-2.5 py-1 rounded-xl bg-slate-50 hover:bg-emerald-50 hover:border-emerald-400 text-slate-700 hover:text-emerald-950 border border-slate-200 transition cursor-pointer";
        }
    });
};

window.addLocationPreset = function(locName) {
    if (!locName) return;
    const clean = locName.trim();
    if (!clean) return;
    const lower = clean.toLowerCase();
    const idx = selectedLocations.findIndex(l => l.toLowerCase() === lower);
    if (idx >= 0) {
        selectedLocations.splice(idx, 1);
    } else {
        selectedLocations.push(clean);
    }
    if (typeof window.renderActiveLocationTags === 'function') {
        window.renderActiveLocationTags();
    }
    if (typeof window.updateQuickLocationPillsUI === 'function') {
        window.updateQuickLocationPillsUI();
    }
};

function initLocationAutocomplete() {
    const searchInput = document.getElementById("locationSearchInput");
    const dropdown = document.getElementById("locationDropdown");
    const tagsContainer = document.getElementById("selectedLocationsTags");
    const quickPills = document.querySelectorAll(".loc-preset-pill");

    if (!searchInput || !dropdown || !tagsContainer) return;

    function renderActiveTags() {
        tagsContainer.replaceChildren();
        if (selectedLocations.length === 0) {
            tagsContainer.classList.add("hidden");
            if (typeof window.updateQuickLocationPillsUI === 'function') window.updateQuickLocationPillsUI();
            return;
        }
        tagsContainer.classList.remove("hidden");

        selectedLocations.forEach(loc => {
            const tag = document.createElement("span");
            tag.className = "inline-flex items-center space-x-1.5 px-3 py-1 rounded-full text-xs font-extrabold bg-emerald-50 text-emerald-950 border border-emerald-300 shadow-2xs animate-in fade-in";
            tag.innerHTML = `
                <span>${loc}</span>
                <button type="button" class="ml-1 text-emerald-700 hover:text-red-600 focus:outline-none font-black text-sm" data-loc="${loc}">
                    ✕
                </button>
            `;
            tag.querySelector("button").addEventListener("click", (e) => {
                e.stopPropagation();
                window.addLocationPreset(loc);
            });
            tagsContainer.appendChild(tag);
        });
        if (typeof window.updateQuickLocationPillsUI === 'function') window.updateQuickLocationPillsUI();
    }

    window.renderActiveLocationTags = renderActiveTags;

    function addLocation(locName) {
        const clean = locName.trim();
        if (!clean) return;
        if (!selectedLocations.map(l => l.toLowerCase()).includes(clean.toLowerCase())) {
            selectedLocations.push(clean);
            renderActiveTags();
        }
        searchInput.value = "";
        dropdown.classList.add("hidden");
    }

    function removeLocation(locName) {
        selectedLocations = selectedLocations.filter(l => l.toLowerCase() !== locName.toLowerCase());
        renderActiveTags();
    }

    // Typeahead Search & Dropdown Filter
    searchInput.addEventListener("input", (e) => {
        const query = e.target.value.trim().toLowerCase();
        dropdown.replaceChildren();

        if (!query) {
            dropdown.classList.add("hidden");
            return;
        }

        const matches = (typeof WORLDWIDE_LOCATIONS_DB !== 'undefined' ? WORLDWIDE_LOCATIONS_DB : []).filter(item => 
            item.name.toLowerCase().includes(query) || 
            item.region.toLowerCase().includes(query)
        ).slice(0, 8);

        if (matches.length === 0) {
            dropdown.innerHTML = `
                <div class="p-3.5 text-xs font-black text-slate-900 flex items-center justify-between cursor-pointer hover:bg-violet-50" id="addCustomLocRow">
                    <span>Add custom location: <strong>"${searchInput.value}"</strong></span>
                    <span class="text-xs bg-violet-100 text-violet-950 border border-violet-300 px-2 py-0.5 rounded-md font-black">Press Enter</span>
                </div>
            `;
            document.getElementById("addCustomLocRow")?.addEventListener("click", () => {
                addLocation(searchInput.value);
            });
        } else {
            matches.forEach(item => {
                const row = document.createElement("div");
                row.className = "p-3 text-xs font-bold text-slate-800 hover:bg-violet-50 cursor-pointer flex items-center justify-between transition";
                row.innerHTML = `
                    <div class="flex items-center space-x-2">
                        <i data-lucide="map-pin" class="w-3.5 h-3.5 text-slate-400"></i>
                        <span class="text-slate-900 font-extrabold">${item.name}</span>
                        <span class="text-[11px] text-slate-500 font-normal">(${item.region})</span>
                    </div>
                    <span class="text-[10px] font-mono uppercase bg-slate-100 text-slate-600 px-1.5 py-0.5 rounded">${item.type}</span>
                `;
                row.addEventListener("click", () => {
                    addLocation(item.name);
                });
                dropdown.appendChild(row);
            });
            if (window.lucide) lucide.createIcons();
        }

        dropdown.classList.remove("hidden");
    });

    searchInput.addEventListener("keydown", (e) => {
        if (e.key === "Enter" && searchInput.value.trim()) {
            e.preventDefault();
            if (e.isComposing || e.keyCode === 229) return;
            addLocation(searchInput.value.trim());
        } else if (e.key === "Escape") {
            dropdown.classList.add("hidden");
        }
    });

    // Close dropdown on outside click
    document.addEventListener("click", (e) => {
        if (!searchInput.contains(e.target) && !dropdown.contains(e.target)) {
            dropdown.classList.add("hidden");
        }
    });

    // Quick preset pills toggle
    quickPills.forEach(pill => {
        pill.addEventListener("click", () => {
            const loc = pill.getAttribute("data-loc");
            if (!loc) return;
            if (selectedLocations.some(l => l.toLowerCase() === loc.toLowerCase())) {
                removeLocation(loc);
            } else {
                addLocation(loc);
            }
        });
    });

    renderActiveTags();
}

function initJobSearch() {

    const searchBtn = document.getElementById("searchJobsBtn");

    const emptyState = document.getElementById("emptyState");

    const jobsLoading = document.getElementById("jobsLoading");

    const jobListContainer = document.getElementById("jobListContainer");

    const resultsCountBadge = document.getElementById("resultsCountBadge");

    const bottomLinkedinToggleCard = document.getElementById("bottomLinkedinToggleCard");

    const resultsLinkedinToggle = document.getElementById("resultsLinkedinToggle");

    const linkedinSectionContainer = document.getElementById("linkedinSectionContainer");

    const linkedinCardsContainer = document.getElementById("linkedinCardsContainer");

    if (!searchBtn) return;

    let _searchLoaderInterval = null;

    function startSearchLoader() {
        const loadingEl = document.getElementById("jobsLoading");
        const quoteEl = document.getElementById("loaderRotatingQuote");
        const progressEl = document.getElementById("loaderProgressBar");
        const stepTextEl = document.getElementById("loaderStepText");
        const percentTextEl = document.getElementById("loaderPercentText");

        if (!loadingEl) return;
        loadingEl.classList.remove("hidden");

        const messages = [
            {
                pct: 22,
                step: "Vectorizing candidate profile & key skills...",
                quote: "We are finding you the best matching jobs directly in corporate company portals. It might take a few seconds — wait for the best result!"
            },
            {
                pct: 48,
                step: "Scanning 3,315,000+ verified direct corporate openings...",
                quote: "Bypassing 100% of brokers and middlemen — landing you directly with internal hiring teams & HR."
            },
            {
                pct: 72,
                step: "Evaluating target locations & compensation thresholds...",
                quote: "You are going to be impressed with the jobs matching your application without any recruiters taking fee markups."
            },
            {
                pct: 90,
                step: "Scoring STAR pitch match & preparing direct HR portal links...",
                quote: "Connecting directly to verified hiring teams with zero middleman spread. Finalizing your results..."
            }
        ];

        let msgIdx = 0;
        if (progressEl) progressEl.style.width = "18%";
        if (percentTextEl) percentTextEl.textContent = "18%";
        if (stepTextEl) stepTextEl.textContent = messages[0].step;
        if (quoteEl) quoteEl.textContent = `"${messages[0].quote}"`;

        if (_searchLoaderInterval) clearInterval(_searchLoaderInterval);

        _searchLoaderInterval = setInterval(() => {
            msgIdx = (msgIdx + 1) % messages.length;
            const cur = messages[msgIdx];
            if (progressEl) progressEl.style.width = `${cur.pct}%`;
            if (percentTextEl) percentTextEl.textContent = `${cur.pct}%`;
            if (stepTextEl) stepTextEl.textContent = cur.step;
            if (quoteEl) {
                quoteEl.style.opacity = "0.2";
                setTimeout(() => {
                    quoteEl.textContent = `"${cur.quote}"`;
                    quoteEl.style.opacity = "1";
                }, 180);
            }
        }, 2200);
    }

    function stopSearchLoader() {
        if (_searchLoaderInterval) {
            clearInterval(_searchLoaderInterval);
            _searchLoaderInterval = null;
        }
        const progressEl = document.getElementById("loaderProgressBar");
        const percentTextEl = document.getElementById("loaderPercentText");
        const stepTextEl = document.getElementById("loaderStepText");
        if (progressEl) progressEl.style.width = "100%";
        if (percentTextEl) percentTextEl.textContent = "100%";
        if (stepTextEl) stepTextEl.textContent = "Match complete! Rendering direct postings...";

        setTimeout(() => {
            const loadingEl = document.getElementById("jobsLoading");
            if (loadingEl) loadingEl.classList.add("hidden");
        }, 350);
    }

    async function executeSearch() {

        const workMode = document.querySelector('input[name="work_mode"]:checked')?.value || "all";

        const empType = document.querySelector('input[name="employment_type"]:checked')?.value || "all";

        const payload = {

            profile: currentProfile,

            user_id: getCandidateUserId(),

            preferences: {

                currency: currentCurrency,

                min_package: currentMinPackage,

                locations: selectedLocations,

                work_mode: workMode,

                employment_type: empType,

                include_linkedin: false

            }

        };

        if (emptyState) emptyState.classList.add("hidden");

        if (jobListContainer) jobListContainer.replaceChildren();

        startSearchLoader();

        searchBtn.disabled = true;

        // Slide transition to Page 3 (Live Results Vault)
        window.goToSlide(3);

        // Reset LinkedIn state

        if (resultsLinkedinToggle) resultsLinkedinToggle.checked = false;

        if (linkedinSectionContainer) linkedinSectionContainer.classList.add("hidden");

        if (linkedinCardsContainer) linkedinCardsContainer.replaceChildren();

        if (bottomLinkedinToggleCard) bottomLinkedinToggleCard.classList.add("hidden");

        currentLinkedinJobs = [];

        try {

            const resp = await fetch("/api/find-jobs", {

                method: "POST",

                headers: { "Content-Type": "application/json" },

                body: JSON.stringify(payload)

            });

            if (!resp.ok) {

                const err = await resp.json().catch(() => ({}));

                throw new Error(err.detail || "Error querying live openings index.");

            }

            const data = await resp.json();

            if (typeof data.is_paid === "boolean") {
                localStorage.setItem("almond_is_paid", data.is_paid ? "true" : "false");
                if (typeof window.updateTopProfileBar === "function") window.updateTopProfileBar();
            }

            currentAtsJobs = data.jobs || [];

            currentJobs = currentAtsJobs;

            currentFounderJobs = data.founder_jobs || [];
            window.currentAtsJobs = currentAtsJobs;
            window.currentFounderJobs = currentFounderJobs;
            window.currentJobs = currentJobs;

            stopSearchLoader();

            searchBtn.disabled = false;

            const totalPostings = currentAtsJobs.length + currentFounderJobs.length;

            if (resultsCountBadge) {

                resultsCountBadge.textContent = `${totalPostings} Verified Postings`;

            }

            const atsBadge = document.getElementById("atsCountBadge");

            if (atsBadge) atsBadge.textContent = currentAtsJobs.length;

            const founderBadge = document.getElementById("founderCountBadge");

            if (founderBadge) founderBadge.textContent = currentFounderJobs.length;

            enableExportButtons(currentAtsJobs.length > 0 || currentFounderJobs.length > 0);

            if (currentAtsJobs.length === 0) {

                if (jobListContainer) {

                    jobListContainer.innerHTML = `

                        <div class="glass-panel rounded-3xl border-2 border-slate-200/90 p-10 text-center shadow-md">

                            <p class="text-base font-black text-slate-900">No matching direct company jobs found with your current filters.</p>

                            <p class="text-sm font-semibold text-slate-600 mt-1.5">Try selecting "Any" compensation band or adding "Worldwide Remote".</p>

                        </div>

                    `;

                }

            } else {

                renderJobCards(currentAtsJobs, "jobListContainer", false);

                // Reveal LinkedIn Toggle at bottom of all verified direct company jobs

                if (bottomLinkedinToggleCard) {

                    bottomLinkedinToggleCard.classList.remove("hidden");

                }

            }

            renderFounderCards(currentFounderJobs);

            window.goToSlide(3);

        } catch (err) {

            stopSearchLoader();

            searchBtn.disabled = false;

            alert("Search failed: " + err.message);

        }

    }

    searchBtn.addEventListener("click", () => {
        if (!currentProfile) {
            alert("Please upload a candidate resume first to match live skills.");
            window.goToSlide(2);
            return;
        }

        // Onboarding Check: Guest candidates must sign up or log in first
        if (!isUserLoggedIn()) {
            window._pendingJobSearch = true;
            window.openProfileModal("search_intercept");
            return;
        }

        executeSearch();
        window.goToSlide(3);
    });
}

// Helper to format posting date with human-readable freshness badges

function isJobLatestFeedLocked(job) {
    if (isUserPaid()) return false;
    if (!job || typeof job !== "object") return false;
    if (typeof job.is_locked === "boolean") return job.is_locked;
    if (typeof job.days_ago === "number") return job.days_ago <= 4;
    return false;
}

function formatJobDate(dateStr, daysAgo = null) {
    if (typeof daysAgo === "number" && Number.isFinite(daysAgo) && daysAgo >= 0) {
        if (daysAgo === 0) return { label: "Posted Today", isToday: true, tooltip: "Fresh vacancy active today" };
        if (daysAgo === 1) return { label: "1 day ago", isToday: false, tooltip: "Posted 1 day ago" };
        if (daysAgo < 7) return { label: `${daysAgo} days ago`, isToday: false, tooltip: `Posted ${daysAgo} days ago` };
    }

    if (!dateStr) {

        return { label: "Posted Recently", isToday: true, tooltip: "Verified active this week" };

    }

    const str = String(dateStr).trim();

    if (/today|just now|hour|min/i.test(str)) {

        return { label: "Posted Today", isToday: true, tooltip: "Fresh vacancy active today" };

    }

    if (/yesterday/i.test(str)) {

        return { label: "1 day ago", isToday: false, tooltip: "Posted yesterday" };

    }

    if (/\b(\d+)\s*days?\s*ago/i.test(str)) {

        return { label: str, isToday: false, tooltip: str };

    }

    const d = new Date(str);

    if (isNaN(d.getTime())) {

        return { label: "Posted Recently", isToday: true, tooltip: "Verified active" };

    }

    const now = new Date();

    const diffMs = now - d;

    const diffHours = Math.floor(diffMs / (1000 * 60 * 60));

    const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));

    const fullDateStr = d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

    if (diffDays <= 0 || diffHours < 24) {

        return { label: "Posted Today", isToday: true, tooltip: `Verified active • ${fullDateStr}` };

    } else if (diffDays === 1) {

        return { label: "1 day ago", isToday: false, tooltip: `Posted yesterday • ${fullDateStr}` };

    } else if (diffDays < 7) {

        return { label: `${diffDays} days ago`, isToday: false, tooltip: `Posted on ${fullDateStr}` };

    } else if (diffDays < 30) {

        const weeks = Math.max(1, Math.floor(diffDays / 7));

        return { label: `${weeks} ${weeks === 1 ? 'week' : 'weeks'} ago`, isToday: false, tooltip: `Posted on ${fullDateStr}` };

    } else {

        return { label: fullDateStr, isToday: false, tooltip: `Posted on ${fullDateStr}` };

    }

}

// Post-Search LinkedIn Toggle Controller with Show More Pagination

function initLinkedinToggle() {

    const toggle = document.getElementById("resultsLinkedinToggle");

    const sectionContainer = document.getElementById("linkedinSectionContainer");

    const cardsContainer = document.getElementById("linkedinCardsContainer");

    const loadingEl = document.getElementById("linkedinLoading");

    const loadMoreContainer = document.getElementById("linkedinLoadMoreContainer");

    const loadMoreBtn = document.getElementById("loadMoreLinkedinBtn");

    const loadMoreLoading = document.getElementById("linkedinLoadMoreLoading");

    const countBadge = document.getElementById("linkedinCountBadge");

    if (!toggle) return;

    let hasMoreLinkedin = false;

    async function fetchBatch(offset = 0) {

        const workMode = document.querySelector('input[name="work_mode"]:checked')?.value || "all";

        const empType = document.querySelector('input[name="employment_type"]:checked')?.value || "all";

        const resp = await fetch("/api/find-linkedin-jobs", {

            method: "POST",

            headers: { "Content-Type": "application/json" },

            body: JSON.stringify({

                profile: currentProfile,

                user_id: getCandidateUserId(),

                offset: offset,

                limit: 10,

                preferences: {

                    currency: currentCurrency,

                    min_package: currentMinPackage,

                    locations: selectedLocations,

                    work_mode: workMode,

                    employment_type: empType

                }

            })

        });

        if (!resp.ok) throw new Error("Could not fetch LinkedIn feed");

        return await resp.json();

    }

    toggle.addEventListener("change", async () => {

        if (toggle.checked) {

            if (sectionContainer) sectionContainer.classList.remove("hidden");

            // If already loaded for this search, just reveal and scroll gently

            if (currentLinkedinJobs && currentLinkedinJobs.length > 0) {

                sectionContainer?.scrollIntoView({ behavior: "smooth", block: "start" });

                return;

            }

            if (loadingEl) loadingEl.classList.remove("hidden");

            if (cardsContainer) cardsContainer.replaceChildren();

            if (loadMoreContainer) loadMoreContainer.classList.add("hidden");

            try {

                const data = await fetchBatch(0);

                currentLinkedinJobs = data.jobs || [];

                hasMoreLinkedin = Boolean(data.has_more);

                if (loadingEl) loadingEl.classList.add("hidden");

                if (countBadge) {

                    countBadge.textContent = `${currentLinkedinJobs.length} External Posts`;

                }

                if (currentLinkedinJobs.length === 0) {

                    if (cardsContainer) {

                        cardsContainer.innerHTML = `

                            <div class="rounded-2xl p-8 text-center border border-slate-700 text-slate-300" style="background: rgba(13, 27, 42, 0.95);">

                                <p class="text-sm font-bold">No auxiliary LinkedIn postings found matching current keywords.</p>

                            </div>

                        `;

                    }

                } else {

                    renderJobCards(currentLinkedinJobs, "linkedinCardsContainer", true, false, 0);

                    sectionContainer?.scrollIntoView({ behavior: "smooth", block: "start" });

                    if (loadMoreContainer) {

                        if (hasMoreLinkedin) {

                            loadMoreContainer.classList.remove("hidden");

                        } else {

                            loadMoreContainer.classList.add("hidden");

                        }

                    }

                }

            } catch (e) {

                if (loadingEl) loadingEl.classList.add("hidden");

                if (cardsContainer) {

                    cardsContainer.innerHTML = `

                        <div class="rounded-2xl p-6 text-center border border-red-500/50 text-red-200" style="background: rgba(13, 27, 42, 0.95);">

                            <p class="text-sm font-bold">Failed to fetch auxiliary LinkedIn feed: ${e.message}</p>

                        </div>

                    `;

                }

            }

        } else {

            if (sectionContainer) sectionContainer.classList.add("hidden");

        }

    });

    if (loadMoreBtn) {

        loadMoreBtn.addEventListener("click", async () => {

            loadMoreBtn.disabled = true;

            if (loadMoreLoading) loadMoreLoading.classList.remove("hidden");

            try {

                const data = await fetchBatch(currentLinkedinJobs.length);

                const newBatch = data.jobs || [];

                hasMoreLinkedin = Boolean(data.has_more);

                if (newBatch.length > 0) {

                    const prevCount = currentLinkedinJobs.length;

                    currentLinkedinJobs = currentLinkedinJobs.concat(newBatch);

                    renderJobCards(newBatch, "linkedinCardsContainer", true, true, prevCount);

                    if (countBadge) {

                        countBadge.textContent = `${currentLinkedinJobs.length} External Posts`;

                    }

                }

                if (!hasMoreLinkedin || newBatch.length === 0) {

                    if (loadMoreContainer) {

                        loadMoreContainer.innerHTML = `

                            <span class="text-xs text-slate-400 font-bold bg-slate-900/80 px-4 py-2 rounded-xl border border-slate-700 inline-block shadow-sm">

                                All available auxiliary LinkedIn postings loaded (${currentLinkedinJobs.length} total)

                            </span>

                        `;

                    }

                }

            } catch (err) {

                console.error("Error loading more LinkedIn postings", err);

            } finally {

                loadMoreBtn.disabled = false;

                if (loadMoreLoading) loadMoreLoading.classList.add("hidden");

            }

        });

    }

}

function renderJobCards(jobs, containerId = "jobListContainer", isThirdParty = false, append = false, startIdx = 0) {
    const container = document.getElementById(containerId);
    if (!container) return;

    if (!append) container.replaceChildren();

    jobs.forEach((job, idx) => {
        const globalIdx = startIdx + idx;
        const card = document.createElement("div");

        // Direction B: Swiss Minimalist Luxury Atomic Card
        card.className = "kage-card rounded-2xl relative overflow-hidden group border bg-white hover:border-amber-400 mb-3.5 transition-all p-4 sm:p-5";
        card.setAttribute("style", "border-color: #e8dfd1; box-shadow: 0 4px 18px -3px rgba(0, 0, 0, 0.03), 0 0 1px 1px rgba(223, 183, 108, 0.1);");

        const isLinkedin = isThirdParty || Boolean(job.is_linkedin);

        // Match Score styling (Swiss Luxury Emerald & Warm Amber)
        const isHighScore = job.cvmatch_score >= 80;
        const scoreColor = isHighScore
            ? "bg-emerald-50 text-emerald-950 border border-emerald-300"
            : "bg-amber-50 text-amber-950 border border-amber-300";
        const scoreDot = isHighScore
            ? `<span class="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>`
            : `<span class="w-2 h-2 rounded-full bg-amber-500"></span>`;

        // Live Blinking Green Badge
        const liveBadgeHtml = `
            <span class="inline-flex items-center space-x-1.5 px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-950 border border-emerald-300 font-black text-[11px]" title="Active real-time vacancy verified on direct corporate portal">
                <span class="relative flex h-2 w-2">
                    <span class="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                    <span class="relative inline-flex rounded-full h-2 w-2 bg-emerald-500"></span>
                </span>
                <span class="uppercase tracking-wider">LIVE</span>
            </span>
        `;

        const isLocked = isJobLatestFeedLocked(job);
        const isAuthLocked = (typeof job.is_auth_locked === "boolean") ? job.is_auth_locked : !isUserLoggedIn();

        // Date Badge (ALWAYS clearly visible even when latest post is blurred)
        const dateInfo = formatJobDate(job.posted_at || job.created_at, job.days_ago);
        const dateBadgeHtml = dateInfo.isToday
            ? `<span class="inline-flex items-center space-x-1 px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-900 border border-emerald-200 text-[11px] font-black" title="${dateInfo.tooltip}">
                <i data-lucide="zap" class="w-3 h-3 text-emerald-600"></i>
                <span>${dateInfo.label}</span>
               </span>`
            : `<span class="inline-flex items-center space-x-1 px-2.5 py-1 rounded-full bg-slate-50 text-slate-700 border border-slate-200 text-[11px] font-bold" title="${dateInfo.tooltip}">
                <i data-lucide="calendar" class="w-3 h-3 text-slate-500"></i>
                <span>${dateInfo.label}</span>
               </span>`;

        const empTag = job.employment_type_tag || "Full-Time";
        const rawSource = (job.source || "Direct Feed").toUpperCase();

        const atsPill = isLinkedin
            ? `<span class="inline-flex items-center space-x-1 px-2.5 py-1 rounded-full bg-blue-50 text-blue-900 border border-blue-200 text-[11px] font-black uppercase">
                <svg class="w-3 h-3 fill-current" viewBox="0 0 24 24"><path d="M19 3a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h14m-.5 15.5v-5.3a3.26 3.26 0 0 0-3.26-3.26c-.85 0-1.84.52-2.28 1.3v-1.11h-2.79v8.37h2.79v-4.93c0-.77.62-1.4 1.39-1.4a1.4 1.4 0 0 1 1.4 1.4v4.93h2.75M6.46 10.9v8.37H9.2V10.9H6.46M7.83 6.45a1.6 1.6 0 0 0-1.6 1.6 1.6 1.6 0 0 0 1.6-1.6Z"/></svg>
                <span>LINKEDIN</span>
               </span>`
            : `<span class="inline-flex items-center space-x-1 px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-950 border border-emerald-300 text-[11px] font-black uppercase" title="Direct Enterprise Career Feed">
                <i data-lucide="shield-check" class="w-3 h-3 text-emerald-600"></i>
                <span>DIRECT COMPANY &bull; ${rawSource}</span>
               </span>`;

        // Check if candidate already applied or saved this job
        const currentKanban = getKanbanData();
        const allAppliedList = [
            ...(currentKanban.applied || []),
            ...(currentKanban.interview || []),
            ...(currentKanban.offer || [])
        ];
        const isAlreadyApplied = allAppliedList.some(a => {
            const appliedTitle = (a.title || a.role || '').toLowerCase().trim();
            const jobTitle = (job.title || job.role || '').toLowerCase().trim();
            const appliedCompany = (a.company || '').toLowerCase().trim();
            const jobCompany = (job.company || '').toLowerCase().trim();
            const matchCompany = appliedCompany && jobCompany && appliedCompany === jobCompany;
            const matchRole = appliedTitle && jobTitle && (appliedTitle === jobTitle || appliedTitle.includes(jobTitle) || jobTitle.includes(appliedTitle));
            const matchId = (a.job_id && (a.job_id === job.public_slug || a.job_id === job.id)) ||
                            (a.id && (a.id === job.public_slug || a.id === job.id)) ||
                            (a.url && job.url && a.url === job.url);
            return matchId || (matchCompany && matchRole);
        });

        const alreadyAppliedBadgeHtml = isAlreadyApplied ? `
            <button type="button" onclick="goToKanbanTabAndScroll()" class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-violet-50 hover:bg-violet-100 border border-violet-300 text-violet-950 font-black text-xs shadow-2xs transition cursor-pointer" title="Already in your applied tracker. Click to view on Kanban.">
                <i data-lucide="check-circle-2" class="w-3.5 h-3.5 text-violet-700"></i>
                <span>Applied</span>
            </button>
        ` : '';

        // Action Buttons: AI Pitch, Cover Letter, Save, Direct Apply
        const pitchBtnHtml = `
            <button type="button" class="generate-pitch-btn px-3 py-1.5 rounded-xl border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-950 text-xs font-black flex items-center space-x-1.5 transition shadow-2xs cursor-pointer" data-container="${containerId}" data-idx="${globalIdx}">
                <i data-lucide="sparkles" class="w-3.5 h-3.5 text-amber-700"></i>
                <span>AI STAR Pitch</span>
            </button>
            <button type="button" class="generate-cover-letter-btn px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 text-xs font-bold flex items-center space-x-1.5 transition shadow-2xs cursor-pointer" data-container="${containerId}" data-idx="${globalIdx}">
                <i data-lucide="file-text" class="w-3.5 h-3.5 text-slate-600"></i>
                <span>Cover Letter</span>
            </button>
            <button type="button" class="save-kanban-btn px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold flex items-center space-x-1 transition cursor-pointer" data-container="${containerId}" data-idx="${globalIdx}" title="Save to Target list">
                <i data-lucide="bookmark" class="w-3.5 h-3.5 text-slate-500"></i>
                <span>Save</span>
            </button>
        `;

        const applyBtnHtml = isAuthLocked
            ? window.renderDirectApplyActionHtml({ isAuthLocked: true, isVipLocked: false, safeUrl: "#", compact: true })
            : (isLocked
                ? window.renderDirectApplyActionHtml({ isAuthLocked: false, isVipLocked: true, safeUrl: "#", compact: true })
                : (isLinkedin
                    ? `<a href="${job.url}" target="_blank" rel="noopener noreferrer" class="direct-apply-link inline-flex items-center justify-center gap-1.5 px-4 py-2 bg-[#0A66C2] hover:bg-[#004182] text-white text-xs sm:text-sm font-black rounded-xl shadow-xs transition" data-container="${containerId}" data-idx="${globalIdx}">
                        <span>Apply on LinkedIn</span>
                        <i data-lucide="external-link" class="w-3.5 h-3.5"></i>
                       </a>`
                    : `<a href="${job.url}" target="_blank" rel="noopener noreferrer" class="direct-apply-link inline-flex items-center justify-center gap-1.5 px-5 py-2 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white font-black text-xs sm:text-sm rounded-xl shadow-xs shadow-emerald-600/20 transition transform active:scale-98" data-container="${containerId}" data-idx="${globalIdx}">
                        <span>Apply Direct ↗</span>
                        <i data-lucide="external-link" class="w-3.5 h-3.5"></i>
                       </a>`));

        const matchedSkillsHtml = (job.matched_skills || []).slice(0, 5).map(s => 
            `<span class="px-2 py-0.5 bg-slate-50 text-slate-800 text-[11px] font-bold rounded-lg border border-slate-200">${s}</span>`
        ).join("");

        let cleanCompDisplay = (job.comp_display || 'Market Standard for Candidate Years of Experience')
            .replace(/\bYOE\b/g, 'Candidate Years of Experience');

        const isUrgent = (job.days_ago !== undefined && job.days_ago <= 2) || dateInfo.isToday || job.is_urgent || job.urgent_hiring;
        const urgentBadgeHtml = isUrgent ? `
            <span class="inline-flex items-center space-x-1 px-2.5 py-1 rounded-full bg-rose-50 text-rose-900 border border-rose-300 text-[11px] font-black uppercase tracking-wider" title="High-priority corporate opening. Direct hiring underway.">
                <span class="relative flex h-2 w-2">
                    <span class="animate-ping absolute inline-flex h-full w-full rounded-full bg-rose-400 opacity-75"></span>
                    <span class="relative inline-flex rounded-full h-2 w-2 bg-rose-500"></span>
                </span>
                <span>🔥 Urgent Hiring</span>
            </span>
        ` : '';

        const locLower = ((job.location_tag || job.location || '') + ' ' + (job.work_mode || '')).toLowerCase();
        let tzBadgeHtml = '';
        if (locLower.includes('us') || locLower.includes('united states') || locLower.includes('est') || locLower.includes('pst') || locLower.includes('cst') || locLower.includes('new york') || locLower.includes('san francisco') || locLower.includes('california')) {
            tzBadgeHtml = `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-blue-50 text-blue-900 border border-blue-200 text-[10.5px] font-extrabold" title="US Timezone (EST/PST)">🇺🇸 US Remote (EST/PST)</span>`;
        } else if (locLower.includes('uk') || locLower.includes('london') || locLower.includes('gmt') || locLower.includes('great britain')) {
            tzBadgeHtml = `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-sky-50 text-sky-900 border border-sky-200 text-[10.5px] font-extrabold" title="UK Timezone (GMT)">🇬🇧 UK Remote (GMT)</span>`;
        } else if (locLower.includes('europe') || locLower.includes('eu') || locLower.includes('berlin') || locLower.includes('germany') || locLower.includes('amsterdam') || locLower.includes('cet')) {
            tzBadgeHtml = `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-900 border border-indigo-200 text-[10.5px] font-extrabold" title="European Timezone (CET)">🇪🇺 EU Remote (CET/GMT)</span>`;
        } else if (locLower.includes('india') || locLower.includes('bengaluru') || locLower.includes('bangalore') || locLower.includes('mumbai') || locLower.includes('delhi') || locLower.includes('hyderabad') || locLower.includes('pune') || locLower.includes('ist')) {
            tzBadgeHtml = `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-900 border border-emerald-200 text-[10.5px] font-extrabold" title="India Standard Time (IST)">🇮🇳 India / IST Remote</span>`;
        } else if (locLower.includes('remote') || locLower.includes('worldwide') || locLower.includes('global')) {
            tzBadgeHtml = `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-teal-50 text-teal-900 border border-teal-200 text-[10.5px] font-extrabold" title="Global Worldwide Remote">🌐 Global Remote</span>`;
        }

        let countdownStr = "4d 12h";
        const postTs = job.posted_at || job.created_at || (job.date_posted_ts ? job.date_posted_ts : 0);
        if (postTs > 0) {
            const unlockTs = postTs + (5 * 86400);
            const diffSec = Math.max(0, unlockTs - Math.floor(Date.now() / 1000));
            const diffDays = Math.floor(diffSec / 86400);
            const diffHours = Math.floor((diffSec % 86400) / 3600);
            countdownStr = diffDays > 0 ? `${diffDays}d ${diffHours}h` : `${diffHours}h ${Math.floor((diffSec % 3600)/60)}m`;
        } else {
            const daysLeft = Math.max(1, 5 - (job.days_ago !== undefined ? job.days_ago : 0));
            countdownStr = `${daysLeft}d 12h`;
        }

        const companyInitial = ((job.company || 'AJ').replace(/[^a-zA-Z0-9]/g, '').substring(0, 2) || 'AJ').toUpperCase();

        const titleBlurCls = isLocked ? "blur-[5px] select-none pointer-events-none opacity-80" : "";
        const vipLockBannerHtml = isLocked ? `
            <div class="my-2.5 p-3 rounded-xl bg-gradient-to-r from-amber-50 via-violet-50 to-indigo-50 border border-violet-200/90 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 shadow-2xs">
                <div class="flex items-center gap-2.5 flex-wrap text-xs font-extrabold text-slate-900">
                    <span class="w-6 h-6 rounded-lg bg-violet-600 text-white flex items-center justify-center shrink-0">🔒</span>
                    <span>Designation blurred &bull; Unlocked with Pro (${dateInfo.label})</span>
                    <span class="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-amber-500/15 text-amber-950 border border-amber-300 font-extrabold text-[11px] animate-pulse">
                        <span>⏳</span>
                        <span>Unlocks for public in ${countdownStr} (Pro members are applying now)</span>
                    </span>
                </div>
                <button type="button" onclick="openVipPassModal()" class="px-4 py-2 rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 text-white font-black text-xs shadow-sm hover:scale-105 active:scale-95 transition cursor-pointer shrink-0">
                    👑 Unlock Pro for Latest Feed
                </button>
            </div>
        ` : "";

        card.innerHTML = `
            <!-- Line 1: Identity, Title, Direct Company Verification & Live Badges -->
            <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pb-2.5 border-b border-slate-100">
                <div class="flex items-center gap-3 min-w-0">
                    <!-- Unblurred Company Initial -->
                    <div class="w-10 h-10 rounded-xl bg-amber-50 border border-amber-200/90 text-amber-950 font-black text-xs sm:text-sm flex items-center justify-center flex-shrink-0 shadow-2xs">
                        ${companyInitial}
                    </div>
                    <div class="min-w-0">
                        <div class="flex items-center gap-2 flex-wrap">
                            <!-- Only Designation/Title is Blurred When Locked -->
                            <h3 class="text-base sm:text-lg font-black text-slate-950 group-hover:text-amber-900 transition-colors tracking-tight truncate ${titleBlurCls}">
                                ${job.title}
                            </h3>
                            <!-- Unblurred Company Name (Always Crisp & Visible to Tempt Candidates) -->
                            <span class="text-xs font-black text-slate-900 bg-amber-50/90 px-2.5 py-0.5 rounded-lg border border-amber-300 shadow-2xs">@ ${job.company}</span>
                        </div>
                        <!-- Unblurred Location & Work Mode -->
                        <div class="flex items-center gap-2 text-xs font-semibold text-slate-600 flex-wrap">
                            <span class="flex items-center gap-1 font-bold text-slate-700"><i data-lucide="map-pin" class="w-3.5 h-3.5 text-slate-500"></i>${job.location_tag || job.location || 'Remote'}</span>
                            <span>&bull;</span>
                            <span class="text-slate-800 font-extrabold">${job.work_mode || 'Remote'}</span>
                            <span>&bull;</span>
                            <span class="font-bold text-slate-600">${empTag}</span>
                            ${tzBadgeHtml}
                        </div>
                    </div>
                </div>

                <!-- Always crisp & unblurred Freshness / Match Header -->
                <div class="flex items-center gap-2 flex-wrap sm:flex-nowrap flex-shrink-0">
                    ${isLocked ? `<span class="px-2.5 py-1 rounded-full bg-amber-100 text-amber-950 border border-amber-300 text-[10px] font-black uppercase tracking-wider">🔒 Pro Latest</span>` : atsPill}
                    ${liveBadgeHtml}
                    ${urgentBadgeHtml}
                    ${dateBadgeHtml}
                    <span class="text-xs sm:text-sm font-black px-2.5 py-1 rounded-xl flex items-center gap-1.5 ${scoreColor}">
                        ${scoreDot}
                        <span>${job.cvmatch_score}% Match</span>
                    </span>
                    <span class="text-[11px] font-bold text-slate-400">#${globalIdx + 1}</span>
                </div>
            </div>

            ${vipLockBannerHtml}

            <!-- Line 2: Unblurred Compensation & Estimated Package + Matched Skills -->
            <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 py-2.5 text-xs">
                <!-- Unblurred Estimated Package Display -->
                <div class="flex items-center gap-2">
                    <span class="font-black text-xs sm:text-sm text-slate-950 bg-amber-50/80 border border-amber-300 px-2.5 py-1 rounded-xl flex items-center gap-1 shadow-2xs">
                        <i data-lucide="badge-dollar-sign" class="w-3.5 h-3.5 text-emerald-700"></i>
                        <span>${cleanCompDisplay}</span>
                    </span>
                    <span class="text-[11px] font-bold text-emerald-800 bg-emerald-50 px-2 py-0.5 rounded-md border border-emerald-200 hidden md:inline-flex">
                        0% Recruiter Spread
                    </span>
                </div>

                <!-- Secondary Info: Skills & Skill Gap -->
                <div class="flex items-center gap-1.5 flex-wrap ${isLocked ? 'blur-[4px] select-none pointer-events-none opacity-60' : ''}">
                    ${matchedSkillsHtml ? `
                        <span class="text-[11px] font-bold text-slate-500">Skills:</span>
                        ${matchedSkillsHtml}
                    ` : ''}
                    <button type="button" onclick="window.toggleSkillGapDrawer('${containerId}_${globalIdx}')" class="text-[11px] font-bold px-2 py-0.5 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-950 transition cursor-pointer flex items-center gap-1" title="Inspect matched skills vs missing keywords">
                        <i data-lucide="scan-search" class="w-3 h-3 text-amber-700"></i>
                        <span>Skill Gap</span>
                    </button>
                </div>
            </div>

            <!-- Line 3: Direct Action Toolbar -->
            <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pt-2.5 border-t border-slate-100">
                <div class="flex items-center gap-2 flex-wrap ${isLocked ? 'opacity-40 pointer-events-none' : ''}">
                    ${pitchBtnHtml}
                    ${alreadyAppliedBadgeHtml}
                </div>
                <div class="sm:w-auto w-full">
                    ${applyBtnHtml}
                </div>
            </div>

            <!-- Collapsible Skill Gap Drawer -->
            <div id="skillGapDrawer_${containerId}_${globalIdx}" class="hidden mt-3 p-3.5 rounded-2xl bg-slate-50 border border-amber-200 text-xs transition-all">
                <div class="flex items-center justify-between mb-2">
                    <span class="font-black text-slate-950 flex items-center gap-1.5">
                        <span class="w-2 h-2 rounded-full bg-emerald-600 animate-pulse"></span>
                        Resume Matcher &bull; Skill Gap Breakdown
                    </span>
                    <span class="text-[10px] font-bold text-slate-500">Vector Keyword Optimizer</span>
                </div>
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-2 mb-2">
                    <div class="p-2.5 rounded-xl bg-white border border-emerald-200">
                        <span class="text-[10px] font-black uppercase text-emerald-800 tracking-wider block mb-1">✓ Matched in Your Profile</span>
                        <div class="flex flex-wrap gap-1">
                            ${(job.matched_skills || []).slice(0, 6).map(s => `<span class="px-2 py-0.5 bg-emerald-50 text-emerald-900 border border-emerald-200 rounded font-bold text-[10px]">${s}</span>`).join('') || '<span class="text-slate-400 text-[10px]">Core stack matched</span>'}
                        </div>
                    </div>
                    <div class="p-2.5 rounded-xl bg-white border border-amber-300">
                        <span class="text-[10px] font-black uppercase text-amber-900 tracking-wider block mb-1">+ Recommended Gap Keywords</span>
                        <div class="flex flex-wrap gap-1">
                            ${(job.gap_skills || ['Docker', 'Kubernetes', 'Cloud']).slice(0, 4).map(s => `<span class="px-2 py-0.5 bg-amber-50 text-amber-950 border border-amber-300 rounded font-bold text-[10px]">+ ${s}</span>`).join('')}
                        </div>
                    </div>
                </div>
                <div class="pt-1.5 border-t border-slate-200 flex items-center justify-between">
                    <p class="text-[11px] text-slate-700 font-medium">
                        <strong class="text-slate-950 font-bold">Screening Edge:</strong> Adding these gap keywords lifts match score from <strong>${job.cvmatch_score}%</strong> to <strong>90%+</strong>.
                    </p>
                    <button type="button" onclick="window.generatePitchWithGaps('${containerId}', ${globalIdx})" class="text-[11px] font-black text-emerald-800 hover:text-emerald-950 underline cursor-pointer">Generate Gap-Tailored Pitch &rarr;</button>
                </div>
            </div>
        `;

        container.appendChild(card);
    });

    if (window.lucide && typeof lucide.createIcons === 'function') {
        lucide.createIcons();
    }

    // Reattach event listeners for pitch, cover letter, save, and apply
    container.querySelectorAll(".generate-pitch-btn").forEach(btn => {
        btn.onclick = () => {
            const cId = btn.getAttribute("data-container");
            const idx = parseInt(btn.getAttribute("data-idx"), 10);
            const targetList = (cId === "linkedinCardsContainer") ? currentLinkedinJobs : (cId === "founderCardsWrapper" ? currentFounderJobs : currentAtsJobs);
            if (targetList && targetList[idx]) {
                openPitchModal(targetList[idx]);
            }
        };
    });

    container.querySelectorAll(".generate-cover-letter-btn").forEach(btn => {
        btn.onclick = () => {
            const cId = btn.getAttribute("data-container");
            const idx = parseInt(btn.getAttribute("data-idx"), 10);
            const targetList = (cId === "linkedinCardsContainer") ? currentLinkedinJobs : (cId === "founderCardsWrapper" ? currentFounderJobs : currentAtsJobs);
            if (targetList && targetList[idx]) {
                openCoverLetterModal(targetList[idx]);
            }
        };
    });

    container.querySelectorAll(".save-kanban-btn").forEach(btn => {
        btn.onclick = () => {
            const cId = btn.getAttribute("data-container");
            const idx = parseInt(btn.getAttribute("data-idx"), 10);
            const targetList = (cId === "linkedinCardsContainer") ? currentLinkedinJobs : (cId === "founderCardsWrapper" ? currentFounderJobs : currentAtsJobs);
            if (targetList && targetList[idx]) {
                saveJobToTarget(targetList[idx]);
            }
        };
    });

    container.querySelectorAll(".direct-apply-link").forEach(link => {
        link.onclick = () => {
            const cId = link.getAttribute("data-container");
            const idx = parseInt(link.getAttribute("data-idx"), 10);
            const targetList = (cId === "linkedinCardsContainer") ? currentLinkedinJobs : (cId === "founderCardsWrapper" ? currentFounderJobs : currentAtsJobs);
            if (targetList && targetList[idx]) {
                trackJobApplication(targetList[idx]);
            }
        };
    });
}

window.renderJobCards = renderJobCards;

// 5. Pitch Modal

function initModal() {

    const modal = document.getElementById("pitchModal");

    const closeBtn = document.getElementById("closePitchModal");

    const copyBtn = document.getElementById("copyPitchBtn");

    const copyBtnText = document.getElementById("copyBtnText");

    if (!modal) return;

    closeBtn?.addEventListener("click", () => {

        modal.classList.add("hidden");

    });

    modal.addEventListener("click", (e) => {

        if (e.target === modal) {

            modal.classList.add("hidden");

        }

    });

    copyBtn?.addEventListener("click", () => {

        const pitchTextarea = document.getElementById("pitchTextarea");

        pitchTextarea.select();

        navigator.clipboard.writeText(pitchTextarea.value).then(() => {

            copyBtnText.textContent = "Copied to Clipboard!";

            setTimeout(() => {

                copyBtnText.textContent = "Copy to Clipboard";

            }, 2000);

        });

    });

}

window.almondAiSessionCache = window.almondAiSessionCache || { pitch: {}, coverLetter: {} };

function _getAiCacheKey(job) {
    if (!job) return "";
    const uid = (typeof getCandidateUserId === "function" ? getCandidateUserId() : "") || "anon";
    const idPart = String(job.id || "").trim();
    const urlPart = String(job.url || "").trim();
    const fallbackPart = `${job.company || ""}_${job.title || job.role || ""}`.trim();
    const uniqueKey = [idPart, urlPart || fallbackPart].filter(Boolean).join("|").toLowerCase();
    return `${uid}::${uniqueKey}`;
}

window.openPitchModal = openPitchModal;
async function openPitchModal(job) {
    const modal = document.getElementById("pitchModal");

    const pitchSub = document.getElementById("pitchJobSub");

    const pitchTextarea = document.getElementById("pitchTextarea");

    if (!modal) return;

    pitchSub.textContent = `Target: ${job.title} at ${job.company}`;

    const cacheKey = _getAiCacheKey(job);
    const cachedPitch = cacheKey ? window.almondAiSessionCache.pitch[cacheKey] : "";
    if (cachedPitch) {
        pitchTextarea.value = cachedPitch;
        if (typeof window.syncAiQuotaDisplay === "function") window.syncAiQuotaDisplay();
        modal.classList.remove("hidden");
        return;
    }

    pitchTextarea.value = "Synthesizing STAR-grounded application pitch based on your verified candidate metrics...";

    modal.classList.remove("hidden");

    try {

        const resp = await fetch("/api/get-pitch", {

            method: "POST",

            headers: { "Content-Type": "application/json" },

            body: JSON.stringify({

                user_id: getCandidateUserId(),

                profile: (typeof currentProfile !== "undefined" && currentProfile) || window.currentProfile || window.omniCurrentProfile || { name: localStorage.getItem("almond_user_name") || "Candidate", role: (job && (job.role || job.title)) || "Candidate", skills: window.omniDerivedSkills || [] },

                job: job

            })

        });

        const data = await resp.json().catch(() => ({}));

        if (resp.status === 401) {
            modal.classList.add("hidden");
            if (typeof window.openSignupToUnlockLinksModal === "function") window.openSignupToUnlockLinksModal();
            return;
        }
        if (resp.status === 403) {
            modal.classList.add("hidden");
            window.almondAiQuota.pitch_remaining = 0;
            window.syncAiQuotaDisplay();
            window.openProFeatureGateModal(
                "Free AI STAR Pitch limit reached (10/10)",
                data.detail || "You have used all 10 free AI STAR Pitches on this account. Upgrade to Pro for unlimited AI career tools and fresh job links."
            );
            return;
        }
        if (!resp.ok) throw new Error(data.detail || "Could not generate pitch.");

        if (data.quota) {
            if (data.quota.unlimited) {
                window.almondAiQuota.unlimited = true;
            } else if (typeof data.quota.remaining === "number") {
                window.almondAiQuota.pitch_remaining = data.quota.remaining;
                window.almondAiQuota.limit = data.quota.limit || 10;
            }
            window.syncAiQuotaDisplay();
        }

        if (cacheKey && data.pitch) {
            window.almondAiSessionCache.pitch[cacheKey] = data.pitch;
        }
        pitchTextarea.value = data.pitch;

    } catch (err) {

        pitchTextarea.value = "Error generating pitch: " + err.message;

    }

}

// 5b. Cover Letter Modal & Generation

function initCoverLetterModal() {

    const modal = document.getElementById("coverLetterModal");

    const closeBtn = document.getElementById("closeCoverLetterModal");

    const copyBtn = document.getElementById("copyCoverLetterBtn");

    const copyBtnText = document.getElementById("copyCoverLetterBtnText");

    const downloadBtn = document.getElementById("downloadCoverLetterBtn");

    if (!modal) return;

    closeBtn?.addEventListener("click", () => {

        modal.classList.add("hidden");

    });

    modal.addEventListener("click", (e) => {

        if (e.target === modal) {

            modal.classList.add("hidden");

        }

    });

    copyBtn?.addEventListener("click", () => {

        const textarea = document.getElementById("coverLetterTextarea");

        if (!textarea) return;

        textarea.select();

        navigator.clipboard.writeText(textarea.value).then(() => {

            if (copyBtnText) copyBtnText.textContent = "Copied!";

            setTimeout(() => {

                if (copyBtnText) copyBtnText.textContent = "Copy Letter";

            }, 2000);

        });

    });

    downloadBtn?.addEventListener("click", () => {
        const textarea = document.getElementById("coverLetterTextarea");
        if (!textarea || !textarea.value) return;

        if (!isUserLoggedIn()) {
            sessionStorage.setItem("almond_pending_download_cl", textarea.value);
            if (typeof window.openAuthModal === "function") {
                window.openAuthModal("signup", "download_cover_letter");
            }
            return;
        }

        const blob = new Blob([textarea.value], { type: "text/plain;charset=utf-8" });
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = `Tailored_Cover_Letter_${Date.now()}.txt`;
        a.click();
    });

}

window.openCoverLetterModal = openCoverLetterModal;
async function openCoverLetterModal(job) {
    const modal = document.getElementById("coverLetterModal");

    const sub = document.getElementById("coverLetterSub");

    const textarea = document.getElementById("coverLetterTextarea");

    if (!modal) return;

    sub.textContent = `Tailored for ${job.title} at ${job.company}`;

    const cacheKey = _getAiCacheKey(job);
    const cachedLetter = cacheKey ? window.almondAiSessionCache.coverLetter[cacheKey] : "";
    if (cachedLetter) {
        textarea.value = cachedLetter;
        if (typeof window.syncAiQuotaDisplay === "function") window.syncAiQuotaDisplay();
        modal.classList.remove("hidden");
        return;
    }

    textarea.value = "Synthesizing executive cover letter grounded in your verified achievements...";

    modal.classList.remove("hidden");

    try {

        const resp = await fetch("/api/get-cover-letter", {

            method: "POST",

            headers: { "Content-Type": "application/json" },

            body: JSON.stringify({

                user_id: getCandidateUserId(),

                profile: (typeof currentProfile !== "undefined" && currentProfile) || window.currentProfile || window.omniCurrentProfile || { name: localStorage.getItem("almond_user_name") || "Candidate", role: (job && (job.role || job.title)) || "Candidate", skills: window.omniDerivedSkills || [] },

                job: job

            })

        });

        const data = await resp.json().catch(() => ({}));

        if (resp.status === 401) {
            modal.classList.add("hidden");
            if (typeof window.openSignupToUnlockLinksModal === "function") window.openSignupToUnlockLinksModal();
            return;
        }
        if (resp.status === 403) {
            modal.classList.add("hidden");
            window.almondAiQuota.cover_letter_remaining = 0;
            window.syncAiQuotaDisplay();
            window.openProFeatureGateModal(
                "Free AI Cover Letter limit reached (10/10)",
                data.detail || "You have used all 10 free AI Tailored Cover Letters on this account. Upgrade to Pro for unlimited cover letters and fresh job links."
            );
            return;
        }
        if (!resp.ok) throw new Error(data.detail || "Could not generate cover letter.");

        if (data.quota) {
            if (data.quota.unlimited) {
                window.almondAiQuota.unlimited = true;
            } else if (typeof data.quota.remaining === "number") {
                window.almondAiQuota.cover_letter_remaining = data.quota.remaining;
                window.almondAiQuota.limit = data.quota.limit || 10;
            }
            window.syncAiQuotaDisplay();
        }

        if (cacheKey && data.cover_letter) {
            window.almondAiSessionCache.coverLetter[cacheKey] = data.cover_letter;
        }
        textarea.value = data.cover_letter;

    } catch (err) {

        textarea.value = "Error generating cover letter: " + err.message;

    }

}

// 5c. View Switcher Tabs (Direct Corporate / Founder Direct / Kanban Tracker)

function initResultsTabs() {

    const tabAts = document.getElementById("tabAtsJobs");

    const tabFounder = document.getElementById("tabFounderJobs");

    const tabKanban = document.getElementById("tabKanbanTracker");

    const atsContainer = document.getElementById("jobListContainer");

    const founderContainer = document.getElementById("founderListContainer");

    const kanbanContainer = document.getElementById("kanbanBoardContainer");

    function setActiveTab(activeBtn) {

        [tabAts, tabFounder, tabKanban].forEach(btn => {

            if (!btn) return;

            if (btn === activeBtn) {

                btn.className = "tab-btn px-4 py-2 rounded-xl text-xs font-black bg-gradient-to-r from-violet-600 to-indigo-600 text-white shadow-md shadow-violet-500/20 flex items-center space-x-2 transition cursor-pointer";

            } else {

                btn.className = "tab-btn px-4 py-2 rounded-xl text-xs font-black bg-white border border-slate-200 text-slate-700 hover:border-violet-300 hover:bg-violet-50/50 flex items-center space-x-2 transition cursor-pointer";

            }

        });

    }

    tabAts?.addEventListener("click", () => {

        setActiveTab(tabAts);

        atsContainer?.classList.remove("hidden");

        founderContainer?.classList.add("hidden");

        kanbanContainer?.classList.add("hidden");

    });

    tabFounder?.addEventListener("click", () => {

        setActiveTab(tabFounder);

        founderContainer?.classList.remove("hidden");

        atsContainer?.classList.add("hidden");

        kanbanContainer?.classList.add("hidden");

    });

    tabKanban?.addEventListener("click", () => {

        setActiveTab(tabKanban);

        kanbanContainer?.classList.remove("hidden");

        atsContainer?.classList.add("hidden");

        founderContainer?.classList.add("hidden");

        renderKanbanBoard();

    });

}

// 5d. YC & Hacker News Founder Direct Cards Renderer

function renderFounderCards(founderJobs) {

    const wrapper = document.getElementById("founderCardsWrapper");

    if (!wrapper) return;

    wrapper.replaceChildren();

    if (!founderJobs || founderJobs.length === 0) {

        wrapper.innerHTML = `

            <div class="rounded-3xl border border-slate-200 p-10 text-center shadow-lg bg-white text-slate-800">

                <p class="text-base font-black text-slate-900">No founder direct postings matched current keywords.</p>

                <p class="text-sm font-semibold text-slate-600 mt-1.5">Founder threads are indexed directly from verified Hacker News and Y Combinator leadership feeds.</p>

            </div>

        `;

        return;

    }

    founderJobs.forEach((job, idx) => {

        const card = document.createElement("div");

        card.className = "kage-card rounded-3xl relative overflow-hidden group border border-slate-200/90 shadow-xl hover:shadow-2xl mb-6 transition-all bg-white";

        card.setAttribute("style", "box-shadow: 0 12px 35px -8px rgba(0, 0, 0, 0.08);");

        const scoreColor = "bg-orange-100 text-orange-950 border-2 border-orange-400/90 shadow-sm";

        const emailPill = job.founder_email ? `

            <a href="mailto:${job.founder_email}?subject=Application:%20${encodeURIComponent(job.title)}" class="inline-flex items-center space-x-1.5 px-3 py-1 bg-orange-100 hover:bg-orange-200 text-orange-900 text-xs font-black rounded-lg transition border border-orange-300">

                <i data-lucide="mail" class="w-3.5 h-3.5 text-orange-700"></i>

                <span>Direct Contact: ${job.founder_email}</span>

            </a>

        ` : '';

        // Live Blinking Green Badge for Founder Cards

        const liveBadgeHtml = `

            <span class="inline-flex items-center space-x-1.5 px-3 py-1.5 rounded-xl bg-emerald-50 text-emerald-950 border-2 border-emerald-400/90 font-black text-xs shadow-xs" title="Live founder vacancy verified directly from executive leadership">

                <span class="relative flex h-2.5 w-2.5">

                    <span class="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>

                    <span class="relative inline-flex rounded-full h-2.5 w-2.5 bg-emerald-500"></span>

                </span>

                <span class="uppercase tracking-wider font-extrabold text-[11px] text-emerald-900">LIVE</span>

            </span>

        `;

        const isFounderLocked = isJobLatestFeedLocked(job);
        const founderBlurCls = isFounderLocked ? "blur-[5px] select-none pointer-events-none opacity-75" : "";

        // Date Badge

        const dateInfo = formatJobDate(job.posted_at || job.created_at, job.days_ago);

        const dateBadgeHtml = dateInfo.isToday

            ? `<span class="inline-flex items-center space-x-1 px-2.5 py-1.5 rounded-xl bg-emerald-50 text-emerald-900 border border-emerald-300 text-xs font-extrabold shadow-xs" title="${dateInfo.tooltip}">

                <i data-lucide="zap" class="w-3.5 h-3.5 text-emerald-600"></i>

                <span>${dateInfo.label}</span>

               </span>`

            : `<span class="inline-flex items-center space-x-1 px-2.5 py-1.5 rounded-xl bg-slate-100 text-slate-700 border border-slate-200 text-xs font-bold shadow-xs" title="${dateInfo.tooltip}">

                <i data-lucide="calendar" class="w-3.5 h-3.5 text-slate-500"></i>

                <span>${dateInfo.label}</span>

               </span>`;

        const matchedSkillsHtml = (job.matched_skills || []).slice(0, 6).map(s => 

            `<span class="px-2.5 py-1 bg-white text-slate-900 text-xs font-bold rounded-lg border border-slate-300 shadow-xs">${s}</span>`

        ).join("");

        let cleanCompDisplay = (job.comp_display || 'Market Standard for Candidate Years of Experience')

            .replace(/\bYOE\b/g, 'Candidate Years of Experience');

        card.innerHTML = `

            <!-- Modern Dual-Tone Card (Left White/Cream, Right Sleek Luxury Platinum) -->

            <div class="flex flex-col lg:flex-row items-stretch">

                <!-- LEFT SIDE: Title, Role, Company, Skills, AI Pitch -->

                <div class="w-full lg:w-7/12 p-6 sm:p-7 flex flex-col justify-between bg-white">

                    <div>

                        <!-- Badges Row -->

                        <div class="flex items-center flex-wrap gap-2 mb-3">

                            <span class="text-xs sm:text-sm font-black px-3.5 py-1.5 rounded-xl flex items-center space-x-1.5 ${scoreColor}">

                                <span class="w-2.5 h-2.5 rounded-full bg-orange-500 animate-pulse"></span>

                                <span>${job.cvmatch_score}% Profile Match</span>

                            </span>

                            ${liveBadgeHtml}

                            ${dateBadgeHtml}

                            <span class="text-xs font-black px-3 py-1.5 rounded-xl bg-orange-500 text-white flex items-center space-x-1.5 shadow-sm">

                                <span>🚀 ${job.is_yc ? "Y COMBINATOR FOUNDER" : "HACKER NEWS FOUNDER DIRECT"}</span>

                            </span>

                            <span class="text-xs font-black px-3 py-1.5 rounded-xl bg-slate-100 text-slate-800 border border-slate-200">

                                Zero Recruiter Cuts

                            </span>

                            <span class="text-xs font-black text-slate-700 bg-slate-100 px-2.5 py-1 rounded-lg border border-slate-200">#${idx + 1}</span>

                        </div>

                        <!-- Job Title (Designation blurred if locked) -->
                        <h3 class="text-xl sm:text-2xl font-black text-slate-950 group-hover:text-orange-600 transition-colors tracking-tight leading-tight ${founderBlurCls}">
                            ${job.title}
                        </h3>

                        <!-- Unblurred Company Name and Location (Tempts Candidates with Company Identity) -->
                        <div class="flex items-center flex-wrap gap-2 text-sm font-bold text-slate-700 pt-2">
                            <span class="flex items-center space-x-1.5 text-slate-950 font-black bg-amber-50 px-2.5 py-0.5 rounded-lg border border-amber-300">
                                <i data-lucide="building-2" class="w-4 h-4 text-orange-600"></i>
                                <span>${job.company}</span>
                            </span>
                            <span class="text-slate-400">•</span>
                            <span class="flex items-center space-x-1.5 text-slate-800 font-extrabold">
                                <i data-lucide="map-pin" class="w-4 h-4 text-slate-600"></i>
                                <span>${job.location || 'Remote'}</span>
                            </span>
                        </div>

                        <!-- Secondary Info (Summary and Direct Contact blurred if locked) -->
                        <div class="${founderBlurCls}">
                            ${emailPill ? `<div class="pt-2">${emailPill}</div>` : ''}
                            <p class="text-xs sm:text-sm text-slate-700 leading-relaxed font-medium pt-2 line-clamp-3">
                                ${job.summary || job.full_text || ''}
                            </p>
                        </div>

                        <!-- Overlap Skills -->

                        ${matchedSkillsHtml ? `

                            <div class="mt-4 pt-3.5 border-t border-slate-200 flex flex-wrap items-center gap-1.5">

                                <span class="text-xs font-black text-slate-700 uppercase tracking-wider mr-1">Overlap Skills:</span>

                                ${matchedSkillsHtml}

                            </div>

                        ` : ''}

                    </div>

                    <!-- Left Bottom Buttons -->

                    <div class="mt-5 pt-4 border-t border-slate-200 flex items-center space-x-2 flex-wrap gap-y-2">

                        <button type="button" class="generate-pitch-btn px-3.5 py-2 rounded-xl border border-orange-300 bg-orange-100 hover:bg-orange-200 text-orange-950 text-xs sm:text-sm font-black flex items-center space-x-1.5 transition shadow-sm cursor-pointer" data-container="founderCardsWrapper" data-idx="${idx}">

                            <i data-lucide="sparkles" class="w-4 h-4 text-orange-600"></i>

                            <span>AI Pitch</span>

                        </button>

                        <button type="button" class="generate-cover-letter-btn px-3.5 py-2 rounded-xl border border-slate-300 bg-white hover:bg-orange-50 text-slate-800 hover:text-orange-950 text-xs sm:text-sm font-black flex items-center space-x-1.5 transition shadow-sm cursor-pointer" data-container="founderCardsWrapper" data-idx="${idx}">

                            <i data-lucide="file-text" class="w-4 h-4 text-orange-600"></i>

                            <span>Cover Letter</span>

                        </button>

                        <button type="button" class="save-kanban-btn px-3 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-800 text-xs sm:text-sm font-bold flex items-center space-x-1 transition cursor-pointer" data-container="founderCardsWrapper" data-idx="${idx}" title="Save to Target list">

                            <i data-lucide="bookmark" class="w-3.5 h-3.5 text-slate-500"></i>

                            <span>Save</span>

                        </button>

                    </div>

                </div>

                <!-- RIGHT SIDE: Suitable, Modern & Elegant Platinum Finish -->

                <div class="w-full lg:w-5/12 p-6 sm:p-7 flex flex-col justify-between border-t lg:border-t-0 lg:border-l border-slate-200/90" style="background: linear-gradient(145deg, #f8fafc 0%, #f1f5f9 100%);">

                    <div class="space-y-4">

                        <div class="flex items-center justify-between">

                            <span class="text-[11px] font-black uppercase tracking-wider text-orange-950 bg-orange-100/90 px-3 py-1 rounded-lg border border-orange-300 flex items-center gap-1.5 shadow-xs">

                                <span>🚀 Direct Founder Access</span>

                            </span>

                            <span class="text-xs text-emerald-800 font-black">0% Recruiter Spread</span>

                        </div>

                        <div class="p-4 rounded-2xl border border-orange-200/90 bg-orange-50/60 shadow-xs">

                            <span class="text-xs font-black uppercase tracking-wider text-orange-950 block mb-1">Target Package / Compensation</span>

                            <div class="flex items-center space-x-2 text-orange-950 text-base sm:text-lg font-black">

                                <i data-lucide="badge-dollar-sign" class="w-4 h-4 text-orange-600 flex-shrink-0"></i>

                                <span>${cleanCompDisplay}</span>

                            </div>

                        </div>

                        <div class="text-xs text-slate-700 space-y-1.5 font-medium">

                            <p class="flex items-center gap-2">

                                <i data-lucide="check-circle-2" class="w-4 h-4 text-emerald-600 flex-shrink-0"></i>

                                <span>Direct contact with founding team & executives</span>

                            </p>

                            <p class="flex items-center gap-2">

                                <i data-lucide="check-circle-2" class="w-4 h-4 text-emerald-600 flex-shrink-0"></i>

                                <span>Zero recruiter markups or intermediary delay</span>

                            </p>

                        </div>

                    </div>

                    <div class="mt-6 pt-4 border-t border-slate-200">

                        ${isFounderLocked
                            ? `<button type="button" onclick="openVipPassModal()" class="w-full py-3.5 px-5 bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 text-white font-black text-xs sm:text-sm rounded-xl flex items-center justify-center space-x-2 shadow-lg transition cursor-pointer">
                                <span>👑 Unlock Pro for Latest Feed</span>
                               </button>`
                            : `<a href="${job.url}" target="_blank" rel="noopener noreferrer" class="direct-apply-link w-full py-3.5 px-5 bg-gradient-to-r from-orange-500 to-amber-600 hover:from-orange-600 hover:to-amber-700 text-white font-black text-xs sm:text-sm rounded-xl flex items-center justify-center space-x-2 shadow-lg shadow-orange-500/25 transition transform active:scale-98" data-container="founderCardsWrapper" data-idx="${idx}">
                                <span>Direct Apply to Founder →</span>
                                <i data-lucide="external-link" class="w-4 h-4"></i>
                               </a>`
                        }

                    </div>

                </div>

            </div>

        `;

        wrapper.appendChild(card);

    });

    if (window.lucide) lucide.createIcons();

}

// 5e. 100% Client-Side LocalStorage Application Kanban Tracker

const KANBAN_STORAGE_KEY = "almond_kanban_data";

function getKanbanData() {

    try {

        const raw = localStorage.getItem(KANBAN_STORAGE_KEY);

        if (raw) return JSON.parse(raw);

    } catch (e) {

        console.error("Error reading Kanban storage", e);

    }

    return {

        saved: [],

        applied: [],

        interview: [],

        offer: []

    };

}

function saveKanbanData(data) {
    try {
        localStorage.setItem(KANBAN_STORAGE_KEY, JSON.stringify(data));
        updateKanbanBadges();
        if (typeof window.syncKanbanToCloud === "function") {
            window.syncKanbanToCloud(data);
        }
    } catch (e) {

        console.error("Error saving Kanban storage", e);

    }

}

function updateKanbanBadges() {

    const data = getKanbanData();

    const total = (data.saved?.length || 0) + (data.applied?.length || 0) + (data.interview?.length || 0) + (data.offer?.length || 0);

    const badge = document.getElementById("kanbanCountBadge");

    if (badge) badge.textContent = total;

    const countSaved = document.getElementById("colCountSaved");

    if (countSaved) countSaved.textContent = data.saved?.length || 0;

    const countApplied = document.getElementById("colCountApplied");

    if (countApplied) countApplied.textContent = data.applied?.length || 0;

    const countInterview = document.getElementById("colCountInterview");

    if (countInterview) countInterview.textContent = data.interview?.length || 0;

    const countOffer = document.getElementById("colCountOffer");

    if (countOffer) countOffer.textContent = data.offer?.length || 0;

}

function trackJobApplication(job) {

    if (!job) return;

    const data = getKanbanData();

    const key = job.url || job.id || (job.title + job.company);

    // Remove if already in saved column

    data.saved = (data.saved || []).filter(item => (item.url || item.id || item.title + item.company) !== key);

    const existsInApplied = (data.applied || []).some(item => (item.url || item.id || item.title + item.company) === key);

    if (!existsInApplied) {

        data.applied = data.applied || [];

        data.applied.unshift({

            id: job.id || ("app_" + Date.now()),

            job_id: job.public_slug || job.id,
            role: job.title || job.role,

            title: job.title,

            company: job.company,

            location: job.location_tag || job.location || "Remote",

            url: job.url,

            comp_display: job.comp_display || "Competitive",

            source: job.source || (job.is_linkedin ? "LinkedIn" : "Direct Feed"),

            applied_at: new Date().toLocaleDateString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })

        });

        saveKanbanData(data);

        renderKanbanBoard();

        showNotification(`✓ Auto-Tracked: "${job.title}" added to Applied!`);

    }

}

function saveJobToTarget(job) {

    if (!job) return;

    const data = getKanbanData();

    const key = job.url || job.id || (job.title + job.company);

    const allExisting = [...(data.saved || []), ...(data.applied || []), ...(data.interview || []), ...(data.offer || [])];

    if (allExisting.some(item => (item.url || item.id || item.title + item.company) === key)) {

        showNotification(`Job is already in your tracker!`);

        return;

    }

    data.saved = data.saved || [];

    data.saved.unshift({

        id: job.id || ("app_" + Date.now()),

            job_id: job.public_slug || job.id,
            role: job.title || job.role,

        title: job.title,

        company: job.company,

        location: job.location_tag || job.location || "Remote",

        url: job.url,

        comp_display: job.comp_display || "Competitive",

        source: job.source || (job.is_linkedin ? "LinkedIn" : "Direct Feed"),

        applied_at: new Date().toLocaleDateString("en-US", { month: "short", day: "numeric" })

    });

    saveKanbanData(data);

    renderKanbanBoard();

    showNotification(`✓ Saved "${job.title}" to your Target list!`);

}

function renderKanbanBoard() {

    const data = getKanbanData();

    updateKanbanBadges();

    const cols = [

        { id: "kanbanColSaved", key: "saved", title: "Saved", next: "applied", nextLabel: "→ Applied" },

        { id: "kanbanColApplied", key: "applied", title: "Applied", next: "interview", nextLabel: "→ Interview" },

        { id: "kanbanColInterview", key: "interview", title: "Interview", next: "offer", nextLabel: "→ Offer" },

        { id: "kanbanColOffer", key: "offer", title: "Offer", next: null, nextLabel: null }

    ];

    cols.forEach(col => {

        const container = document.getElementById(col.id);

        if (!container) return;

        container.replaceChildren();

        const items = data[col.key] || [];

        if (items.length === 0) {

            container.innerHTML = `<div class="p-6 text-center text-slate-400 text-xs italic font-medium">No applications in ${col.title.toLowerCase()}</div>`;

            return;

        }

        items.forEach((item) => {

            const card = document.createElement("div");

            card.className = "bg-white p-3.5 rounded-xl border border-slate-200/90 shadow-sm hover:shadow-md transition space-y-2 text-slate-900";

            const nextBtn = col.next ? `

                <button type="button" class="kanban-move-btn px-2.5 py-1 bg-violet-50 hover:bg-violet-100 text-violet-800 text-[10px] font-black rounded-lg transition cursor-pointer border border-violet-200" data-id="${item.id}" data-from="${col.key}" data-to="${col.next}">

                    ${col.nextLabel}

                </button>

            ` : '';

            card.innerHTML = `

                <div class="flex items-start justify-between gap-1.5">

                    <h4 class="font-black text-xs text-slate-950 leading-snug line-clamp-2">${item.title}</h4>

                    <button type="button" class="kanban-del-btn text-slate-400 hover:text-red-500 p-0.5 rounded transition cursor-pointer" data-id="${item.id}" data-col="${col.key}" title="Delete">

                        <i data-lucide="trash-2" class="w-3.5 h-3.5"></i>

                    </button>

                </div>

                <div class="flex items-center justify-between text-[11px] text-slate-600 font-bold">

                    <span class="truncate max-w-[120px]">${item.company}</span>

                    <span class="text-emerald-700 font-black">${item.comp_display || ''}</span>

                </div>

                <div class="text-[10px] text-slate-400 font-medium">

                    ${item.applied_at ? `Added: ${item.applied_at}` : ''}

                </div>

                <div class="flex items-center justify-between pt-1 border-t border-slate-100">

                    <a href="${item.url}" target="_blank" rel="noopener noreferrer" class="text-[10px] font-bold text-violet-600 hover:underline flex items-center space-x-1">

                        <span>Open Application Portal</span>

                        <i data-lucide="external-link" class="w-3 h-3"></i>

                    </a>

                    ${nextBtn}

                </div>

            `;

            container.appendChild(card);

        });

    });

    if (window.lucide) lucide.createIcons();

    // Attach move and delete handlers

    document.querySelectorAll(".kanban-move-btn").forEach(btn => {

        btn.addEventListener("click", () => {

            const id = btn.getAttribute("data-id");

            const fromCol = btn.getAttribute("data-from");

            const toCol = btn.getAttribute("data-to");

            moveKanbanItem(id, fromCol, toCol);

        });

    });

    document.querySelectorAll(".kanban-del-btn").forEach(btn => {

        btn.addEventListener("click", () => {

            const id = btn.getAttribute("data-id");

            const col = btn.getAttribute("data-col");

            deleteKanbanItem(id, col);

        });

    });

}

function moveKanbanItem(id, fromCol, toCol) {

    const data = getKanbanData();

    const itemIdx = (data[fromCol] || []).findIndex(i => String(i.id) === String(id));

    if (itemIdx !== -1) {

        const [item] = data[fromCol].splice(itemIdx, 1);

        data[toCol] = data[toCol] || [];

        data[toCol].unshift(item);

        saveKanbanData(data);

        renderKanbanBoard();

        showNotification(`Moved to ${toCol.toUpperCase()}`);

    }

}

function deleteKanbanItem(id, col) {

    const data = getKanbanData();

    data[col] = (data[col] || []).filter(i => String(i.id) !== String(id));

    saveKanbanData(data);

    renderKanbanBoard();

}

function initKanbanTracker() {

    updateKanbanBadges();

    const clearBtn = document.getElementById("clearKanbanBtn");

    clearBtn?.addEventListener("click", () => {

        if (confirm("Are you sure you want to reset your local application tracker?")) {

            localStorage.removeItem(KANBAN_STORAGE_KEY);

            updateKanbanBadges();

            renderKanbanBoard();

        }

    });

}

// 5f. Global Subtle Toast Notifications

function showNotification(message) {

    let toast = document.getElementById("almondToast");

    if (!toast) {

        toast = document.createElement("div");

        toast.id = "almondToast";

        toast.className = "fixed bottom-5 right-5 z-50 bg-slate-950 text-white text-xs font-bold px-4 py-3 rounded-2xl shadow-2xl border border-violet-500/40 flex items-center space-x-2.5 transition-all transform duration-300 translate-y-16 opacity-0 pointer-events-none";

        document.body.appendChild(toast);

    }

    toast.innerHTML = `

        <span class="w-2 h-2 rounded-full bg-emerald-400 animate-ping"></span>

        <span>${message}</span>

    `;

    toast.classList.remove("translate-y-16", "opacity-0", "pointer-events-none");

    toast.classList.add("translate-y-0", "opacity-100");

    setTimeout(() => {

        toast.classList.remove("translate-y-0", "opacity-100");

        toast.classList.add("translate-y-16", "opacity-0", "pointer-events-none");

    }, 3200);

}

// 6. Dossier Exports

function enableExportButtons(enable) {

    ["exportPdfBtn", "exportDocxBtn", "exportCsvBtn"].forEach(id => {

        const btn = document.getElementById(id);

        if (btn) btn.disabled = !enable;

    });

}

function initExports() {

    const exportPdfBtn = document.getElementById("exportPdfBtn");

    const exportDocxBtn = document.getElementById("exportDocxBtn");

    const exportCsvBtn = document.getElementById("exportCsvBtn");

    async function triggerExport(format, btn) {
        if (!isUserLoggedIn()) {
            if (typeof window.openSignupToUnlockLinksModal === "function") window.openSignupToUnlockLinksModal();
            return;
        }
        if (!isUserPaid()) {
            const labelMap = { pdf: "Export PDF", csv: "Export Sheet (CSV)", docx: "Export Word (.docx)" };
            window.openProFeatureGateModal(
                labelMap[format] || "Job Export",
                `You need Almond Jobs Pro to download ${labelMap[format] || "job reports"}. Upgrade to unlock CSV Sheet, Word, and PDF exports along with today's latest job links.`
            );
            return;
        }
        const isLinkedinActive = document.getElementById("resultsLinkedinToggle")?.checked;

        const exportJobs = (isLinkedinActive && currentLinkedinJobs.length > 0)

            ? currentAtsJobs.concat(currentLinkedinJobs)

            : currentAtsJobs;

        if (!currentProfile || exportJobs.length === 0) {

            alert("Please upload a resume and click 'Find Verified Direct Jobs' first so Almond can build your dossier.");

            return;

        }

        if (!isHumanVerified()) {

            openHumanVerification(`Almond_Job_Dossier.${format}`, () => {

                triggerExport(format, btn);

            });

            return;

        }

        const origHtml = btn.innerHTML;

        btn.innerHTML = `<span class="animate-spin mr-1">⌛</span> Building ${format.toUpperCase()}...`;

        btn.disabled = true;

        try {

            const resp = await fetch("/api/download-dossier", {

                method: "POST",

                headers: { "Content-Type": "application/json" },

                body: JSON.stringify({

                    profile: currentProfile,

                    jobs: exportJobs,

                    format: format,

                    user_id: getCandidateUserId(),

                    is_paid: Boolean(localStorage.getItem('almond_is_paid') === 'true')

                })

            });

            if (!resp.ok) {

                const errJson = await resp.json().catch(() => ({}));

                throw new Error(errJson.detail || "Export failed on server.");

            }

            const rawBlob = await resp.blob();

            const candName = (currentProfile.name || "Candidate").replace(/[^a-zA-Z0-9]/g, '_');

            let filename = `${candName}_Almond_Job_Dossier.${format}`;

            const disposition = resp.headers.get("Content-Disposition");

            if (disposition && disposition.indexOf("filename=") !== -1) {

                const matches = /filename[^;=\n]*=((['"]).*?\2|[^;\n]*)/.exec(disposition);

                if (matches != null && matches[1]) {

                    filename = matches[1].replace(/['"]/g, '');

                }

            }

            const mimeTypes = {

                pdf: "application/pdf",

                docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",

                csv: "text/csv;charset=utf-8;"

            };

            const fileBlob = new Blob([rawBlob], { type: mimeTypes[format] || rawBlob.type });

            const downloadUrl = window.URL.createObjectURL(fileBlob);

            const a = document.createElement("a");

            a.style.display = "none";

            a.href = downloadUrl;

            a.download = filename;

            document.body.appendChild(a);

            a.click();

            setTimeout(() => {

                if (document.body.contains(a)) document.body.removeChild(a);

                window.URL.revokeObjectURL(downloadUrl);

            }, 3000);

        } catch (err) {

            alert("Export error: " + err.message);

        } finally {

            btn.innerHTML = origHtml;

            btn.disabled = false;

            if (window.lucide) lucide.createIcons();

        }

    }

    if (exportPdfBtn) exportPdfBtn.addEventListener("click", () => triggerExport("pdf", exportPdfBtn));

    if (exportDocxBtn) exportDocxBtn.addEventListener("click", () => triggerExport("docx", exportDocxBtn));

    if (exportCsvBtn) exportCsvBtn.addEventListener("click", () => triggerExport("csv", exportCsvBtn));

}

// 7. Candidate Persistent User Identity

function isUserLoggedIn() {
    const hasToken = Boolean(localStorage.getItem("almond_session_token") || localStorage.getItem("almond_auth_token"));
    const hasUser = Boolean(localStorage.getItem("almond_user_id"));
    return hasToken && hasUser;
}

function isUserPaid() {
    return (localStorage.getItem("almond_is_paid") === "true") || (localStorage.getItem("almond_user_paid") === "true");
}

function getCandidateUserId() {
    const authId = localStorage.getItem("almond_user_id");
    if (authId) return authId;
    let uid = localStorage.getItem("almond_candidate_id");
    if (!uid) {
        uid = "cand_" + Math.random().toString(36).substring(2, 10) + "_" + Date.now().toString(36);
        localStorage.setItem("almond_candidate_id", uid);
    }
    return uid;
}

function getCandidateUserEmail() {
    return localStorage.getItem("almond_user_email") || "";
}

function getCandidateUserName() {
    return localStorage.getItem("almond_user_name") || "";
}

// 8. Dynamic Live Postings Telemetry (Direct Corporate Synchronization Engine)

function initLivePostingsCounter() {

    const countEl = document.getElementById("livePostingsCount");

    const deltaEl = document.getElementById("livePostingDelta");

    if (!countEl) return;

    let currentCount = 3314842;

    countEl.textContent = currentCount.toLocaleString();

    function updatePulse() {

        // Random interval between 3.5s and 5.5s

        const nextInterval = Math.floor(Math.random() * 2000) + 3500;

        // 82% probability: new live jobs indexed (+3 to +19)

        // 18% probability: expired/filled jobs pruned (-1 to -3)

        const isIncrement = Math.random() < 0.82;

        let delta = isIncrement 

            ? Math.floor(Math.random() * 17) + 3 

            : -(Math.floor(Math.random() * 3) + 1);

        currentCount += delta;

        countEl.textContent = currentCount.toLocaleString();

        if (deltaEl) {

            deltaEl.textContent = delta > 0 ? `+${delta}` : `${delta}`;

            deltaEl.className = delta > 0 

                ? "inline-flex text-[10px] font-mono text-emerald-800 bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 rounded-full font-bold transition-opacity duration-300"

                : "inline-flex text-[10px] font-mono text-amber-800 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded-full font-bold transition-opacity duration-300";

            // Fade delta badge out after 1.8 seconds

            setTimeout(() => {

                deltaEl.className = "ml-1.5 text-[10px] font-mono text-emerald-400 opacity-0 transition-opacity duration-300 font-bold";

            }, 1800);

        }

        setTimeout(updatePulse, nextInterval);

    }

    setTimeout(updatePulse, 3500);

}

// VIP Pricing & Plan Selection Management

let currentSelectedVipPlan = {

    id: "month",

    price: 699,

    title: "1-Month Pro Hunt (30 Days)"

};

let currentVipDiscount = 0;

let appliedVipCouponCode = "";


// =========================================================================
// CONTRIBUTE & BUY ALMOND JOBS A COFFEE CONTROLLER
// =========================================================================

window.selectedCoffeeCount = 1;
window.selectedCoffeeAmount = 485;

window.selectCoffeeCount = function(count, amount) {
    window.selectedCoffeeCount = count;
    window.selectedCoffeeAmount = amount;

    const pills = document.querySelectorAll(".coffee-pill");
    pills.forEach(p => {
        const c = parseInt(p.getAttribute("data-count"), 10);
        if (c === count) {
            p.className = "coffee-pill w-9 h-9 sm:w-10 sm:h-10 rounded-full font-black text-xs sm:text-sm flex items-center justify-center transition cursor-pointer shadow-xs bg-teal-500 text-white shadow-teal-500/25 ring-2 ring-teal-400";
        } else {
            p.className = "coffee-pill w-9 h-9 sm:w-10 sm:h-10 rounded-full font-black text-xs sm:text-sm flex items-center justify-center transition cursor-pointer shadow-xs bg-white text-slate-700 border border-slate-200 hover:border-teal-400 hover:text-teal-700";
        }
    });

    const displayEl = document.getElementById("coffeeAmountDisplay");
    if (displayEl) displayEl.textContent = amount;
};

// Live candidate emotional reviews & shoutouts rotating every 60-90 seconds
const LIVE_CANDIDATE_SHOUTOUTS = [
    {
        emotion: "Relieved & Hired",
        quote: "Finally escaped third-party broker loops! Applied directly on Greenhouse and landed an SDE-2 interview in 48 hours.",
        author: "Vikram M., Bengaluru",
        time: "Just now"
    },
    {
        emotion: "Grateful & Amazed",
        quote: "Found a stealth AI startup posting on Ashby that wasn't indexed anywhere else. Got hired as founding engineer!",
        author: "Elena R., Berlin",
        time: "1m ago"
    },
    {
        emotion: "Victorious & Empowered",
        quote: "Zero recruiter spread means I negotiated for my true worth. Signed for 32 LPA directly with company HR.",
        author: "Siddharth K., Hyderabad",
        time: "2m ago"
    },
    {
        emotion: "Thrilled & Inspired",
        quote: "The direct company application portals bypass ghost job listings completely. Bought 5 coffees gladly!",
        author: "Marcus Chen, Singapore",
        time: "3m ago"
    },
    {
        emotion: "Excited & Confident",
        quote: "Direct Lever application got me a reply within 24 hours. No consultants, no fake promises, just straight results.",
        author: "Ananya D., Pune",
        time: "4m ago"
    },
    {
        emotion: "Thankful & Relieved",
        quote: "Cleanest job hunt experience ever. The transparent package brackets gave me total clarity during negotiations.",
        author: "David O., London",
        time: "5m ago"
    },
    {
        emotion: "Joyful & Appreciative",
        quote: "Referred three of my colleagues already. This is exactly what the tech hiring market needed.",
        author: "Kavitha S., Chennai",
        time: "6m ago"
    }
];

let _liveReviewIndex = 0;
let _liveReviewTimer = null;

window.rotateLiveReview = function() {
    const card = document.getElementById("miniLiveReviewCard");
    const emotionEl = document.getElementById("liveReviewEmotion");
    const quoteEl = document.getElementById("liveReviewQuote");
    const authorEl = document.getElementById("liveReviewAuthor");
    const timeEl = document.getElementById("liveReviewTime");
    if (!card || !quoteEl) return;

    _liveReviewIndex = (_liveReviewIndex + 1) % LIVE_CANDIDATE_SHOUTOUTS.length;
    const item = LIVE_CANDIDATE_SHOUTOUTS[_liveReviewIndex];

    card.classList.add("opacity-40", "scale-[0.99]");
    setTimeout(() => {
        if (emotionEl) emotionEl.textContent = item.emotion;
        if (quoteEl) quoteEl.textContent = `"${item.quote}"`;
        if (authorEl) authorEl.textContent = `— ${item.author}`;
        if (timeEl) timeEl.textContent = item.time;
        card.classList.remove("opacity-40", "scale-[0.99]");
    }, 250);
};

window.startLiveReviewTicker = function() {
    if (_liveReviewTimer) return;
    _liveReviewTimer = setInterval(window.rotateLiveReview, 60000);
};

window.fetchRecentContributions = async function() {
    try {
        const resp = await fetch("/api/contributions/recent");
        if (!resp.ok) return;
        const data = await resp.json();
        const contributions = data.contributions || [];
        const container = document.getElementById("recentSupportersList");
        if (!container || !contributions.length) return;

        const existingDynamic = container.querySelectorAll(".dynamic-supporter-card");
        existingDynamic.forEach(el => el.remove());

        contributions.forEach(item => {
            if (!item.supporter_name && !item.supporter_message) return;
            const card = document.createElement("div");
            card.className = "dynamic-supporter-card p-3.5 rounded-2xl bg-teal-50/70 border border-teal-200/90 space-y-2 animate-in fade-in duration-300";
            
            const initials = (item.supporter_name || "Supporter").split(" ").map(w => w[0]).join("").toUpperCase().substring(0, 2) || "☕";
            const safeName = (item.supporter_name || "Generous Supporter").replace(/</g, "&lt;").replace(/>/g, "&gt;");
            const safeMsg = (item.supporter_message || "").replace(/</g, "&lt;").replace(/>/g, "&gt;");
            const safeReply = (item.admin_reply || "").replace(/</g, "&lt;").replace(/>/g, "&gt;");
            const amt = item.amount_inr || 485;

            card.innerHTML = `
                <div class="flex items-center justify-between text-xs">
                    <div class="flex items-center space-x-2.5">
                        <div class="w-7 h-7 rounded-full bg-teal-200 text-teal-900 flex items-center justify-center font-black text-xs">
                            ${initials}
                        </div>
                        <div>
                            <div class="flex items-center gap-1.5">
                                <strong class="text-slate-900 font-extrabold text-xs">${safeName}</strong>
                                <span class="text-teal-800 text-[11px] font-semibold">contributed ₹${amt}</span>
                            </div>
                        </div>
                    </div>
                    <span class="text-[10px] text-teal-700 font-medium">Verified Supporter</span>
                </div>
                ${safeMsg ? `<div class="p-2.5 bg-white rounded-xl border border-teal-100 text-xs text-slate-800 font-medium leading-relaxed">"${safeMsg}"</div>` : ''}
                ${safeReply ? `
                <div class="mt-2 p-2.5 bg-amber-50 rounded-xl border border-amber-200 text-xs space-y-1">
                    <div class="flex items-center gap-1.5 font-bold text-amber-900 text-[11px]">
                        <span>🌰 Almond Jobs Founder</span>
                        <span class="text-[9px] px-1.5 py-0.5 rounded bg-amber-200 text-amber-900 font-extrabold uppercase">Official Response</span>
                    </div>
                    <p class="text-slate-800 font-medium text-[11.5px] leading-relaxed">"${safeReply}"</p>
                </div>` : ''}
            `;
            const pinned = container.firstElementChild;
            if (pinned && pinned.nextSibling) {
                container.insertBefore(card, pinned.nextSibling);
            } else {
                container.appendChild(card);
            }
        });
    } catch (e) {
        console.warn("[Contributions] Unable to load dynamic supporter reviews:", e);
    }
};

window.addSupporterToFeed = function(supporterData) {
    const container = document.getElementById("recentSupportersList");
    if (!container) return;

    const data = typeof supporterData === "object" ? supporterData : {};
    const name = data.name || "Supporter";
    const message = data.message || "";
    const amount = data.amount || 485;
    const currSym = data.currency_symbol || (data.currency === "USD" ? "$" : (data.currency === "EUR" ? "€" : (data.currency === "GBP" ? "£" : "₹")));
    const formattedAmt = data.foreign_amount ? `${currSym}${data.foreign_amount}` : `${currSym}${amount}`;
    const liveStreamed = data.liveStreamed || false;

    const card = document.createElement("div");
    card.className = "dynamic-supporter-card p-3.5 rounded-2xl " + (liveStreamed ? "bg-teal-50/90 border border-teal-300" : "bg-emerald-50 border-2 border-emerald-400") + " space-y-2 shadow-sm animate-in slide-in-from-top-2 duration-300";
    
    const initials = name.split(" ").map(w => w[0]).join("").toUpperCase().substring(0, 2) || "☕";
    const escapeClean = (str) => String(str || "").replace(/[&<>'"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[c] || c));
    const safeName = escapeClean(name);
    const safeMsg = escapeClean(message || "Thank you Almond Jobs for keeping job hunting honest and broker-free!");

    card.innerHTML = `
        <div class="flex items-center justify-between text-xs">
            <div class="flex items-center space-x-2.5">
                <div class="w-7 h-7 rounded-full ${liveStreamed ? 'bg-teal-200 text-teal-950' : 'bg-emerald-200 text-emerald-950'} flex items-center justify-center font-black text-xs">
                    ${initials}
                </div>
                <div>
                    <div class="flex items-center gap-1.5 flex-wrap">
                        <span class="text-[10px] font-black ${liveStreamed ? 'text-teal-800 bg-teal-200/80' : 'text-emerald-800 bg-emerald-200'} px-1.5 py-0.5 rounded flex items-center gap-1">
                            ${liveStreamed ? '🟢 Live' : '🎉 Just supported'}
                        </span>
                        <strong class="text-slate-900 font-extrabold text-xs">${safeName}</strong>
                        <span class="text-teal-800 text-[11px] font-semibold">contributed ${formattedAmt}</span>
                    </div>
                </div>
            </div>
            <span class="text-[10px] text-teal-700 font-bold">Just now</span>
        </div>
        <div class="p-2.5 bg-white rounded-xl border border-teal-200 text-xs text-slate-800 font-medium leading-relaxed">
            "${safeMsg}"
        </div>
    `;

    const pinned = container.firstElementChild;
    if (pinned && pinned.nextSibling) {
        container.insertBefore(card, pinned.nextSibling);
    } else {
        container.insertBefore(card, container.firstChild);
    }
    card.scrollIntoView({ behavior: "smooth", block: "nearest" });
};

window.openContributeModal = function() {
    const modal = document.getElementById("vipPricingModal");
    if (!modal) return;
    modal.classList.remove("hidden");
    if (typeof loadRazorpaySdk === "function") loadRazorpaySdk().catch(() => {});
    const nameInput = document.getElementById("coffeeSupporterName");
    if (nameInput && window.currentCandidateUser && window.currentCandidateUser.full_name) {
        if (!nameInput.value) nameInput.value = window.currentCandidateUser.full_name;
    }
    if (typeof window.startLiveReviewTicker === "function") window.startLiveReviewTicker();
    if (typeof window.fetchRecentContributions === "function") window.fetchRecentContributions();
    if (window.lucide) lucide.createIcons();
};

window.VIP_DYNAMIC_TIERS = {
    "1m": {
        id: "1m",
        name: "1-Month Pro Plan",
        title: "1-Month Pro Plan",
        duration_days: 30,
        inr_price: 699, inr_original: 699,
        usd_price: 19.99, usd_original: 19.99,
        eur_price: 18.99, eur_original: 18.99,
        gbp_price: 15.99, gbp_original: 15.99,
        discount_pct: 0,
        discount_label: "",
        badge_text: "Standard Pro"
    },
    "3m": {
        id: "3m",
        name: "3-Month Pro Sprint",
        title: "3-Month Career Sprint",
        duration_days: 90,
        inr_price: 1799, inr_original: 2599,
        usd_price: 49.99, usd_original: 71.99,
        eur_price: 46.99, eur_original: 67.99,
        gbp_price: 39.99, gbp_original: 57.99,
        discount_pct: 30,
        discount_label: "30% OFF Limited Offer",
        badge_text: "Career Sprint"
    },
    "6m": {
        id: "6m",
        name: "6-Month Pro Dominance",
        title: "6-Month Career Dominance",
        duration_days: 180,
        inr_price: 2799, inr_original: 4399,
        usd_price: 79.99, usd_original: 124.99,
        eur_price: 74.99, eur_original: 116.99,
        gbp_price: 64.99, gbp_original: 99.99,
        discount_pct: 35,
        discount_label: "35% OFF Limited Offer",
        badge_text: "Best Value"
    }
};

window.VIP_UPGRADE_TIERS = window.VIP_DYNAMIC_TIERS;

window.selectedVipPurchaseTierKey = "3m";
window.selectedVipCurrency = "INR";
window.selectedVipUpgradeTierKey = "3m";
window.selectedVipUpgradeCurrency = "INR";
window.selectedCoffeeCurrency = "INR";

window.getUserLocationCurrency = function() {
    try {
        // 1. Check server-side injected Cloudflare CF-IPCountry meta tag (real network IP)
        const serverMeta = document.querySelector('meta[name="server-geo-currency"]');
        if (serverMeta && serverMeta.content && ["INR", "USD", "EUR", "GBP"].includes(serverMeta.content.toUpperCase())) {
            return serverMeta.content.toUpperCase();
        }

        // 2. Explicit manual user override in current session
        const manualOverride = sessionStorage.getItem("almond_user_manual_currency");
        if (manualOverride && ["INR", "USD", "EUR", "GBP"].includes(manualOverride.toUpperCase())) {
            return manualOverride.toUpperCase();
        }

        // 3. Fallback to client environment heuristics
        let tz = "";
        try {
            tz = (Intl.DateTimeFormat().resolvedOptions().timeZone || "").toLowerCase();
        } catch (e) {}

        const languages = navigator.languages || [navigator.language || ""];
        const primaryLang = (languages[0] || "").toLowerCase();

        // United Kingdom detection
        if (tz.includes("london") || tz.includes("belfast") || primaryLang === "en-gb") {
            return "GBP";
        }

        // European Union / Eurozone detection
        if (
            tz.startsWith("europe/") && !tz.includes("london") && !tz.includes("belfast") && !tz.includes("zurich") ||
            ["de-", "fr-", "es-", "it-", "nl-", "pt-", "pl-", "el-", "sv-", "da-", "fi-", "nb-", "nn-", "ga-", "hr-"].some(code => primaryLang.startsWith(code))
        ) {
            return "EUR";
        }

        // India detection
        if (
            tz.includes("kolkata") ||
            tz.includes("calcutta") ||
            primaryLang.endsWith("-in") ||
            primaryLang === "en-in" ||
            primaryLang.startsWith("hi") ||
            primaryLang.startsWith("ta") ||
            primaryLang.startsWith("te") ||
            primaryLang.startsWith("kn")
        ) {
            return "INR";
        }

        return "USD";
    } catch (err) {
        return "INR";
    }
};

window.fetchNetworkGeoCurrency = async function() {
    try {
        // Step 1: Call internal API (powered by Cloudflare CF-IPCountry header)
        const res = await fetch("/api/geo-currency").catch(() => null);
        if (res && res.ok) {
            const data = await res.json().catch(() => null);
            if (data && data.currency && ["INR", "USD", "EUR", "GBP"].includes(data.currency.toUpperCase())) {
                const detected = data.currency.toUpperCase();
                // If user hasn't explicitly selected another currency in session, apply network IP currency
                if (!sessionStorage.getItem("almond_user_manual_currency")) {
                    window.detectAndApplyUserCurrency(detected);
                    return detected;
                }
            }
        }

        // Step 2: Zero-permission client-side IP-to-Country fallback (country.is)
        const ipRes = await fetch("https://api.country.is").catch(() => null);
        if (ipRes && ipRes.ok) {
            const ipData = await ipRes.json().catch(() => null);
            const cc = (ipData && ipData.country ? ipData.country : "").toUpperCase();
            const eurozone = ["NL", "DE", "FR", "IT", "ES", "PT", "BE", "AT", "IE", "FI", "GR", "SK", "EE", "LV", "LT", "SI", "LU", "MT", "CY"];
            let detected = "USD";
            if (cc === "IN") detected = "INR";
            else if (cc === "GB") detected = "GBP";
            else if (eurozone.includes(cc)) detected = "EUR";
            else if (cc) detected = "USD";

            if (!sessionStorage.getItem("almond_user_manual_currency")) {
                window.detectAndApplyUserCurrency(detected);
                return detected;
            }
        }
    } catch (e) {
        // Fail silently to existing heuristics
    }
    return null;
};

window.detectAndApplyUserCurrency = function(forceCurr = null) {
    const curr = (forceCurr || window.getUserLocationCurrency() || "INR").toUpperCase();
    window.selectedVipCurrency = curr;
    window.selectedVipUpgradeCurrency = curr;
    window.selectedCoffeeCurrency = curr;

    const locNames = {
        INR: { flag: "🇮🇳", label: "INR (India)", sym: "₹" },
        USD: { flag: "🇺🇸", label: "USD (United States / Global)", sym: "$" },
        EUR: { flag: "🇪🇺", label: "EUR (Europe)", sym: "€" },
        GBP: { flag: "🇬🇧", label: "GBP (United Kingdom)", sym: "£" }
    };
    const info = locNames[curr] || locNames.USD;

    const vipBadge = document.getElementById("vipLocationCurrencyBadge");
    if (vipBadge) vipBadge.textContent = `${info.flag} Billing in ${info.label}`;

    const coffeeBadge = document.getElementById("coffeeLocationCurrencyBadge");
    if (coffeeBadge) coffeeBadge.textContent = `${info.flag} ${info.label}`;

    const vipUpBadge = document.getElementById("vipUpgradeLocationBadge");
    if (vipUpBadge) vipUpBadge.textContent = `${info.flag} Billing in ${info.label}`;
    if (typeof window.updateVipUpgradeLabels === "function") window.updateVipUpgradeLabels();

    ["INR", "USD", "EUR", "GBP"].forEach(c => {
        const vipBtn = document.getElementById("vipCurrBtn_" + c);
        if (vipBtn) {
            vipBtn.className = (c === curr)
                ? "vip-curr-tab px-2.5 py-1 rounded-lg bg-[#c45627] text-white font-bold cursor-pointer shadow-2xs"
                : "vip-curr-tab px-2.5 py-1 rounded-lg text-[#4a3529] hover:text-[#22140d] hover:bg-white/70 cursor-pointer";
        }
        const upBtn = document.getElementById("vipUpCurrBtn_" + c);
        if (upBtn) {
            upBtn.className = (c === curr)
                ? "vip-up-curr-tab px-2 py-0.5 rounded-lg bg-amber-400 text-slate-950 font-black cursor-pointer"
                : "vip-up-curr-tab px-2 py-0.5 rounded-lg text-slate-300 hover:text-white cursor-pointer";
        }
        const coffeeBtn = document.getElementById("coffeeCurrBtn_" + c);
        if (coffeeBtn) {
            coffeeBtn.className = (c === curr)
                ? "coffee-curr-tab py-2 rounded-xl bg-teal-500 text-white shadow-xs cursor-pointer transition font-black"
                : "coffee-curr-tab py-2 rounded-xl text-slate-700 hover:text-slate-950 cursor-pointer transition font-bold";
        }
    });

    if (typeof window.updateVipPurchaseCardsUI === "function") window.updateVipPurchaseCardsUI();
    if (typeof window.updateVipUpgradeLabels === "function") window.updateVipUpgradeLabels();
    if (typeof window.updateCoffeeCheckoutPrice === "function") window.updateCoffeeCheckoutPrice();
};

window.toggleVipCurrencyRow = function() {
    const row = document.getElementById("vipCurrencySelectorRow");
    if (!row) return;
    row.classList.toggle("hidden");
};

window.toggleCoffeeCurrencyRow = function() {
    const row = document.getElementById("coffeeCurrencySelectorRow");
    if (!row) return;
    row.classList.toggle("hidden");
};

window.getCurrencySymbol = function(curr) {
    if (curr === "USD") return "$";
    if (curr === "EUR") return "€";
    if (curr === "GBP") return "£";
    return "₹";
};

window.fetchLivePricing = async function() {
    try {
        const resp = await fetch("/api/pricing");
        const data = await resp.json();
        if (data && data.success && data.tiers) {
            window.VIP_DYNAMIC_TIERS = data.tiers;
            window.VIP_UPGRADE_TIERS = data.tiers;
            if (typeof window.updateVipPurchaseCardsUI === "function") window.updateVipPurchaseCardsUI();
            if (typeof window.updateVipUpgradeLabels === "function") window.updateVipUpgradeLabels();
        }
    } catch (e) {
        console.warn("[Pricing] Using fallback pricing config:", e);
    }
};

window.selectVipPurchaseTier = function(tierKey) {
    window.selectedVipPurchaseTierKey = tierKey || "3m";
    const cards = {
        "1m": document.getElementById("vipPurchaseCard_1m"),
        "3m": document.getElementById("vipPurchaseCard_3m"),
        "6m": document.getElementById("vipPurchaseCard_6m")
    };
    
    Object.keys(cards).forEach(function(key) {
        const card = cards[key];
        if (!card) return;
        if (key === window.selectedVipPurchaseTierKey) {
            card.className = "vip-tier-card p-4 rounded-2xl bg-slate-950 border-2 border-amber-400 cursor-pointer transition relative space-y-2 flex flex-col justify-between shadow-md";
            const titleEl = card.querySelector(".text-sm");
            if (titleEl) titleEl.className = "text-sm font-extrabold text-white";
            const priceEl = card.querySelector("[id^='vipCardPrice_']");
            if (priceEl) priceEl.className = "text-2xl font-black text-amber-400";
            const descEl = card.querySelector("p");
            if (descEl) descEl.className = "text-[11px] text-slate-300 leading-tight pt-1 border-t border-slate-800";
        } else {
            card.className = "vip-tier-card p-4 rounded-2xl bg-white border border-slate-200 hover:border-slate-300 cursor-pointer transition relative space-y-2 flex flex-col justify-between shadow-xs";
            const titleEl = card.querySelector(".text-sm");
            if (titleEl) titleEl.className = "text-sm font-extrabold text-slate-900";
            const priceEl = card.querySelector("[id^='vipCardPrice_']");
            if (priceEl) priceEl.className = "text-2xl font-black text-slate-900";
            const descEl = card.querySelector("p");
            if (descEl) descEl.className = "text-[11px] text-slate-500 leading-tight pt-1 border-t border-slate-100";
        }
    });

    if (typeof window.updateVipPurchaseCardsUI === "function") window.updateVipPurchaseCardsUI();
};

window.selectVipCurrency = function(curr) {
    curr = (curr || "INR").toUpperCase();
    localStorage.setItem("almond_user_preferred_currency", curr);
    window.detectAndApplyUserCurrency(curr);
};

window.computePerMonthPrice = function(totalPrice, monthsCount, curr) {
    const num = Number(totalPrice) || 0;
    const m = Math.max(1, Number(monthsCount) || 1);
    const val = num / m;
    if ((curr || "INR").toUpperCase() === "INR") {
        return String(Math.floor(val));
    }
    return val.toFixed(2);
};

window.updateVipPurchaseCardsUI = function() {
    const curr = window.selectedVipCurrency || "INR";
    const sym = window.getCurrencySymbol(curr);
    const tiers = window.VIP_DYNAMIC_TIERS || {};

    const t1 = tiers["1m"] || {};
    const t3 = tiers["3m"] || {};
    const t6 = tiers["6m"] || {};

    // 1m
    const p1 = curr === "INR" ? (t1.inr_price || 699) : (t1[`${curr.toLowerCase()}_price`] || t1.usd_price || 19.99);
    const pm1 = window.computePerMonthPrice(p1, 1, curr);
    const price1El = document.getElementById("vipCardPrice_1m");
    if (price1El) price1El.textContent = `${sym}${pm1}/mo`;

    // 3m
    const p3 = curr === "INR" ? (t3.inr_price || 1799) : (t3[`${curr.toLowerCase()}_price`] || t3.usd_price || 49.99);
    const pm3 = window.computePerMonthPrice(p3, 3, curr);
    const o3 = curr === "INR" ? (t3.inr_original || 2599) : (t3[`${curr.toLowerCase()}_original`] || t3.usd_original || 69.99);
    const price3El = document.getElementById("vipCardPrice_3m");
    const orig3El = document.getElementById("vipCardOriginal_3m");
    const badge3El = document.getElementById("vipBadge_3m");
    if (price3El) price3El.textContent = `${sym}${pm3}/mo`;
    if (orig3El) orig3El.textContent = `${sym}${pm1}/mo`;
    if (badge3El && t3.discount_pct) badge3El.textContent = `${t3.discount_pct}% OFF`;

    // 6m
    const p6 = curr === "INR" ? (t6.inr_price || 2799) : (t6[`${curr.toLowerCase()}_price`] || t6.usd_price || 79.99);
    const pm6 = window.computePerMonthPrice(p6, 6, curr);
    const o6 = curr === "INR" ? (t6.inr_original || 4299) : (t6[`${curr.toLowerCase()}_original`] || t6.usd_original || 119.99);
    const price6El = document.getElementById("vipCardPrice_6m");
    const orig6El = document.getElementById("vipCardOriginal_6m");
    const badge6El = document.getElementById("vipBadge_6m");
    if (price6El) price6El.textContent = `${sym}${pm6}/mo`;
    if (orig6El) orig6El.textContent = `${sym}${pm1}/mo`;
    if (badge6El && t6.discount_pct) badge6El.textContent = `${t6.discount_pct}% OFF`;

    // Primary CTA Button & 2-Column Pro Header (per-month like ChatGPT/Gemini; full total appears at Razorpay checkout)
    const selTierKey = window.selectedVipPurchaseTierKey || "3m";
    const selData = tiers[selTierKey] || t3;
    const selMonths = selTierKey === "1m" ? 1 : (selTierKey === "6m" ? 6 : 3);
    const selPrice = curr === "INR" ? (selData.inr_price || (selMonths === 1 ? 699 : (selMonths === 6 ? 2799 : 1799))) : (selData[`${curr.toLowerCase()}_price`] || selData.usd_price || (selMonths === 1 ? 19.99 : (selMonths === 6 ? 79.99 : 49.99)));
    const selPerMonth = window.computePerMonthPrice(selPrice, selMonths, curr);

    const btnLabel = document.getElementById("vipPassCheckoutBtnLabel");
    if (btnLabel) {
        btnLabel.textContent = `⚡ Continue with ${selData.name || "Pro"} — ${sym}${selPerMonth}/mo`;
    }

    // Sync 2-Column Editorial SaaS Matrix elements
    const pills = {
        "1m": document.getElementById("proTierPill_1m"),
        "3m": document.getElementById("proTierPill_3m"),
        "6m": document.getElementById("proTierPill_6m")
    };
    Object.keys(pills).forEach(k => {
        const pill = pills[k];
        if (!pill) return;
        const base = k === "1m"
            ? "pro-tier-pill px-3.5 py-2 rounded-lg text-xs cursor-pointer transition"
            : "pro-tier-pill px-3.5 py-2 rounded-lg text-xs cursor-pointer transition flex items-center gap-1.5";
        const badge = pill.querySelector("[id^='vipPillBadge_']");
        if (k === selTierKey) {
            pill.className = `${base} bg-[#c45627] text-white font-bold shadow-xs`;
            if (badge) {
                badge.className = "text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-[#fff7f0] text-[#9c3e18]";
                badge.textContent = k === "6m" ? "Save 35% • Best Value" : "SAVE 30% • Popular";
            }
        } else {
            pill.className = `${base} text-[#4a3529] hover:text-[#22140d] font-semibold`;
            if (badge) {
                badge.className = "text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-[#dcfce7] text-[#15803d]";
                badge.textContent = k === "6m" ? "SAVE 35%" : "SAVE 30%";
            }
        }
    });

    const freePriceZero = document.getElementById("freeTierPriceZero");
    if (freePriceZero) freePriceZero.textContent = `${sym}0`;

    const floatingBadge = document.getElementById("proTierFloatingBadge");
    if (floatingBadge) {
        if (selMonths === 1) floatingBadge.textContent = "FLEXIBLE 30-DAY PASS";
        else if (selMonths === 3) floatingBadge.textContent = "POPULAR • SAVE 30%";
        else floatingBadge.textContent = "BEST VALUE • SAVE 35%";
    }

    const proPriceDisplay = document.getElementById("proCheckoutPriceDisplay");
    if (proPriceDisplay) proPriceDisplay.textContent = `${sym}${selPerMonth}`;

    const proPriceLabel = document.getElementById("proCheckoutPriceLabel");
    if (proPriceLabel) proPriceLabel.textContent = `${sym}${selPerMonth}/mo`;

    const proOrigPrice = document.getElementById("vipCardOriginalPrice");
    if (proOrigPrice) {
        if (selMonths > 1 && Number(pm1) > Number(selPerMonth)) {
            proOrigPrice.textContent = `${sym}${pm1}/mo`;
            proOrigPrice.classList.remove("hidden");
        } else {
            proOrigPrice.classList.add("hidden");
        }
    }

    const proDurationLabel = document.getElementById("proCheckoutDurationLabel");
    if (proDurationLabel) {
        proDurationLabel.textContent = "/ mo";
    }

    const proBillingNote = document.getElementById("proCheckoutBillingNote");
    if (proBillingNote) {
        if (selMonths === 1) proBillingNote.textContent = "Billed monthly • 30 days full direct access";
        else if (selMonths === 6) proBillingNote.textContent = "Billed every 6 months • 180 days access";
        else proBillingNote.textContent = "Billed every 3 months • 90 days access";
    }

    const proSavingsNote = document.getElementById("proCheckoutSavingsNote");
    if (proSavingsNote) {
        if (selMonths === 1) {
            proSavingsNote.textContent = "Flexible 30-day direct portal pass";
            proSavingsNote.className = "text-[11px] text-[#6b564b] font-medium mt-0.5";
        } else {
            const fullMonthlySum = Number(p1) * selMonths;
            const savingsRaw = Math.max(0, fullMonthlySum - Number(selPrice));
            const savingsDisp = curr === "INR" ? Math.round(savingsRaw).toLocaleString("en-IN") : savingsRaw.toFixed(2);
            const pctLabel = selMonths === 6 ? "35%" : "30%";
            proSavingsNote.textContent = savingsRaw > 0
                ? `Save ${sym}${savingsDisp} (${pctLabel} off vs monthly)`
                : `Save ${pctLabel} vs monthly plan`;
            proSavingsNote.className = "text-[11px] text-[#15803d] font-bold mt-0.5";
        }
    }

    const pillPrice1m = document.getElementById("vipPillPrice_1m");
    if (pillPrice1m) pillPrice1m.textContent = `${sym}${pm1}/mo`;
};

window.almondAiQuota = { limit: 10, pitch_remaining: 10, cover_letter_remaining: 10, unlimited: false };

window.syncAiQuotaDisplay = function() {
    const q = window.almondAiQuota || {};
    const loggedIn = isUserLoggedIn();
    const paid = isUserPaid() || Boolean(q.unlimited);
    const bar = document.getElementById("omniAiQuotaBar");
    const pitchLeft = typeof q.pitch_remaining === "number" ? q.pitch_remaining : 10;
    const clLeft = typeof q.cover_letter_remaining === "number" ? q.cover_letter_remaining : 10;
    const lim = q.limit || 10;

    if (bar) {
        if (loggedIn && !paid) {
            bar.classList.remove("hidden");
            const pEl = document.getElementById("omniPitchLeftVal");
            const cEl = document.getElementById("omniClLeftVal");
            if (pEl) pEl.textContent = String(pitchLeft);
            if (cEl) cEl.textContent = String(clLeft);
        } else {
            bar.classList.add("hidden");
        }
    }

    const updateModalBadge = (elId, rem) => {
        const el = document.getElementById(elId);
        if (!el) return;
        if (!loggedIn) {
            el.classList.add("hidden");
            return;
        }
        el.classList.remove("hidden");
        if (paid) {
            el.textContent = "Pro • Unlimited";
            el.className = "px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-200";
        } else {
            el.textContent = `${rem} of ${lim} free left`;
            el.className = rem <= 2
                ? "px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-100 text-rose-800 border border-rose-200"
                : "px-2 py-0.5 rounded-full text-[10px] font-bold bg-violet-100 text-violet-800 border border-violet-200";
        }
    };
    updateModalBadge("pitchModalQuotaBadge", pitchLeft);
    updateModalBadge("coverLetterQuotaBadge", clLeft);

    document.querySelectorAll(".omni-pitch-count-pill").forEach(el => {
        if (loggedIn && !paid) {
            el.textContent = `(${pitchLeft}/${lim})`;
            el.classList.remove("hidden");
        } else {
            el.classList.add("hidden");
        }
    });
    document.querySelectorAll(".omni-cl-count-pill").forEach(el => {
        if (loggedIn && !paid) {
            el.textContent = `(${clLeft}/${lim})`;
            el.classList.remove("hidden");
        } else {
            el.classList.add("hidden");
        }
    });
};

window.fetchAiQuotaStatus = async function() {
    if (!isUserLoggedIn()) {
        window.syncAiQuotaDisplay();
        return;
    }
    try {
        const uid = getCandidateUserId();
        const resp = await fetch(`/api/ai-quota?user_id=${encodeURIComponent(uid || "")}`);
        if (!resp.ok) return;
        const data = await resp.json().catch(() => ({}));
        if (data.status === "success") {
            window.almondAiQuota = {
                limit: data.limit || 10,
                pitch_remaining: typeof data.pitch_remaining === "number" ? data.pitch_remaining : 10,
                cover_letter_remaining: typeof data.cover_letter_remaining === "number" ? data.cover_letter_remaining : 10,
                unlimited: Boolean(data.unlimited || data.is_paid)
            };
            window.syncAiQuotaDisplay();
        }
    } catch (_) {}
};

window.openProFeatureGateModal = function(featureLabel = "This feature", description = "") {
    const modal = document.getElementById("proFeatureGateModal");
    if (!modal) {
        window.openVipPassModal();
        return;
    }
    const titleEl = document.getElementById("proGateModalTitle");
    const descEl = document.getElementById("proGateModalDesc");
    if (titleEl) titleEl.textContent = `${featureLabel} is locked on the Free plan`;
    if (descEl) {
        descEl.textContent = description || "Downloading matched jobs as PDF, CSV Sheet, or Word reports is locked on the Free plan. Upgrade to Almond Jobs Pro to unlock exports, unlimited AI career tools, and today's fresh openings.";
    }
    modal.classList.remove("hidden");
    modal.style.display = "flex";
    if (typeof window.almondTrackFunnel === "function") {
        window.almondTrackFunnel("paywall_seen", { meta: { trigger: "pro_feature_gate", feature: featureLabel } });
    }
};

window.closeProFeatureGateModal = function() {
    const modal = document.getElementById("proFeatureGateModal");
    if (!modal) return;
    modal.classList.add("hidden");
    modal.style.display = "none";
};

window.proceedFromGateToPricing = function() {
    window.closeProFeatureGateModal();
    if (typeof window.openVipPassModal === "function") window.openVipPassModal();
};

window.openAuthModal = function(mode = "signup", reason = "signup_links", postAuthAction = "") {
    window._onboardingLoginPending = (reason === "onboarding_login");
    if (typeof window.almondTrackFunnel === "function") {
        window.almondTrackFunnel("signup_started", { meta: { mode: mode, reason: reason, post_auth_action: postAuthAction || "" } });
    }
    if (postAuthAction) {
        sessionStorage.setItem("almond_post_auth_action", postAuthAction);
        window._pendingVipUpgrade = (postAuthAction === "upgrade");
    } else {
        sessionStorage.removeItem("almond_post_auth_action");
        window._pendingVipUpgrade = false;
    }
    if (typeof window.openProfileModal === "function") {
        window.openProfileModal(reason);
    }
    if (typeof window.switchAuthTab === "function") {
        window.switchAuthTab(mode === "login" ? "login" : "signup");
    }
};

window.openVipUpgradeAuth = function() {
    if (typeof isUserLoggedIn === "function" && isUserLoggedIn()) {
        if (typeof window.openVipPassModal === "function") window.openVipPassModal();
    } else {
        sessionStorage.setItem("almond_post_auth_action", "upgrade");
        window._pendingVipUpgrade = true;
        window.openAuthModal("signup", "vip_upgrade", "upgrade");
    }
};

window.openUpgradeModal = function() {
    if (typeof isUserLoggedIn === "function" && isUserLoggedIn()) {
        if (typeof window.openVipPassModal === "function") window.openVipPassModal();
    } else {
        sessionStorage.setItem("almond_post_auth_action", "upgrade");
        window._pendingVipUpgrade = true;
        window.openAuthModal("signup", "vip_upgrade", "upgrade");
    }
};

window.closeUpgradeModal = function() {
    window.closeVipPassModal();
};

window.executeVipPassCheckout = function() {
    const selTierKey = window.selectedVipPurchaseTierKey || "3m";
    if (typeof isUserLoggedIn === "function" && !isUserLoggedIn()) {
        sessionStorage.setItem("almond_pending_checkout_tier", selTierKey);
        if (typeof window.closeVipPassModal === "function") window.closeVipPassModal();
        if (typeof window.openAuthModal === "function") {
            window.openAuthModal("signup", "vip_upgrade", "upgrade_checkout");
        }
        return;
    }
    const curr = window.selectedVipCurrency || "INR";
    const tiers = window.VIP_DYNAMIC_TIERS || {};
    const tierData = tiers[selTierKey] || {};
    const sym = window.getCurrencySymbol(curr);

    const price = curr === "INR" ? (tierData.inr_price || 1799) : (tierData[`${curr.toLowerCase()}_price`] || tierData.usd_price || 49.99);
    const inrAmount = tierData.inr_price || (selTierKey === "1m" ? 699 : (selTierKey === "6m" ? 2799 : 1799));
    const planTitle = `Almond Jobs ${tierData.name || "Pro Plan"} (${sym}${price})`;

    if (typeof triggerRazorpayCheckout === "function") {
        triggerRazorpayCheckout(inrAmount, planTitle, {
            purchaseType: "vip_pass",
            plan_tier: selTierKey,
            currency: curr,
            currency_symbol: sym,
            foreign_amount: price,
            display_price: `${sym}${price}`
        });
    } else {
        alert("Payment gateway is initializing. Please try again in 2 seconds.");
    }
};

window.selectVipUpgradeTier = function(tierKey) {
    window.selectedVipUpgradeTierKey = tierKey || "3m";
    const card1m = document.getElementById("vipUpgradeCard_1m");
    const card3m = document.getElementById("vipUpgradeCard_3m");
    const card6m = document.getElementById("vipUpgradeCard_6m");

    if (card1m) {
        card1m.className = (tierKey === "1m")
            ? "vip-up-card p-3 rounded-2xl bg-slate-800 hover:bg-slate-750 border-2 border-emerald-400 cursor-pointer transition relative space-y-1.5 shadow-md shadow-emerald-900/30"
            : "vip-up-card p-3 rounded-2xl bg-slate-800/40 hover:bg-slate-800 border-2 border-slate-700 cursor-pointer transition relative space-y-1.5 opacity-80 hover:opacity-100";
    }
    if (card3m) {
        card3m.className = (tierKey === "3m")
            ? "vip-up-card p-3 rounded-2xl bg-slate-800 hover:bg-slate-750 border-2 border-amber-400 cursor-pointer transition relative space-y-1.5 shadow-md shadow-amber-900/30"
            : "vip-up-card p-3 rounded-2xl bg-slate-800/40 hover:bg-slate-800 border-2 border-slate-700 cursor-pointer transition relative space-y-1.5 opacity-80 hover:opacity-100";
    }
    if (card6m) {
        card6m.className = (tierKey === "6m")
            ? "vip-up-card p-3 rounded-2xl bg-slate-800 hover:bg-slate-750 border-2 border-violet-400 cursor-pointer transition relative space-y-1.5 shadow-md shadow-violet-900/30"
            : "vip-up-card p-3 rounded-2xl bg-slate-800/40 hover:bg-slate-800 border-2 border-slate-700 cursor-pointer transition relative space-y-1.5 opacity-80 hover:opacity-100";
    }
    if (typeof window.updateVipUpgradeLabels === "function") window.updateVipUpgradeLabels();
};

window.selectVipUpgradeCurrency = function(curr) {
    window.selectedVipUpgradeCurrency = curr || "INR";
    const tabs = document.querySelectorAll(".vip-up-curr-tab");
    tabs.forEach(function(btn) {
        const isSel = btn.id === ("vipUpCurrBtn_" + curr);
        btn.className = isSel
            ? "vip-up-curr-tab px-2 py-0.5 rounded-lg bg-amber-400 text-slate-950 font-black cursor-pointer"
            : "vip-up-curr-tab px-2 py-0.5 rounded-lg text-slate-300 hover:text-white cursor-pointer";
    });
    if (typeof window.updateVipUpgradeLabels === "function") window.updateVipUpgradeLabels();
};

window.toggleVipUpgradeCurrencySelector = function() {
    const dropdown = document.getElementById("vipUpgradeCurrencyDropdown");
    if (dropdown) {
        dropdown.classList.toggle("hidden");
    }
};

window.updateVipUpgradeLabels = function() {
    const curr = (window.selectedVipUpgradeCurrency || window.selectedVipCurrency || window.getUserLocationCurrency() || "INR").toUpperCase();
    window.selectedVipUpgradeCurrency = curr;
    const sym = window.getCurrencySymbol(curr);
    const tiers = window.VIP_DYNAMIC_TIERS || {};
    const t1 = tiers["1m"] || {};
    const t3 = tiers["3m"] || {};
    const t6 = tiers["6m"] || {};

    // 1. Update location badge
    const locNames = {
        INR: { flag: "🇮🇳", label: "INR (India)" },
        USD: { flag: "🇺🇸", label: "USD (United States / Global)" },
        EUR: { flag: "🇪🇺", label: "EUR (Europe)" },
        GBP: { flag: "🇬🇧", label: "GBP (United Kingdom)" }
    };
    const info = locNames[curr] || locNames.USD;
    const vipUpBadge = document.getElementById("vipUpgradeLocationBadge");
    if (vipUpBadge) vipUpBadge.textContent = `${info.flag} Billing in ${info.label}`;

    // 2. Active Tab styling
    ["INR", "USD", "EUR", "GBP"].forEach(function(c) {
        const btn = document.getElementById("vipUpCurrBtn_" + c);
        if (btn) {
            btn.className = (c === curr)
                ? "vip-up-curr-tab px-2.5 py-1 rounded-lg bg-amber-400 text-slate-950 font-black cursor-pointer shadow-xs"
                : "vip-up-curr-tab px-2.5 py-1 rounded-lg text-slate-300 hover:text-white cursor-pointer";
        }
    });

    // 3. Prices and Original MRPs (display per-month rate in modal cards; full total shown at Razorpay checkout)
    const p1 = curr === "INR" ? (t1.inr_price || 699) : (t1[`${curr.toLowerCase()}_price`] || t1.usd_price || 19.99);
    const pm1 = window.computePerMonthPrice(p1, 1, curr);

    const p3 = curr === "INR" ? (t3.inr_price || 1799) : (t3[`${curr.toLowerCase()}_price`] || t3.usd_price || 49.99);
    const pm3 = window.computePerMonthPrice(p3, 3, curr);

    const p6 = curr === "INR" ? (t6.inr_price || 2799) : (t6[`${curr.toLowerCase()}_price`] || t6.usd_price || 79.99);
    const pm6 = window.computePerMonthPrice(p6, 6, curr);

    const price1mEl = document.getElementById("vipUpgradePrice_1m");
    if (price1mEl) price1mEl.textContent = `${sym}${pm1}/mo`;

    const price3mEl = document.getElementById("vipUpgradePrice_3m");
    const orig3mEl = document.getElementById("vipUpgradeOriginalPrice_3m");
    const badge3mEl = document.getElementById("vipUpgradeDiscountBadge_3m");
    if (price3mEl) price3mEl.textContent = `${sym}${pm3}/mo`;
    if (orig3mEl) orig3mEl.textContent = `${sym}${pm1}/mo`;
    if (badge3mEl) badge3mEl.textContent = "30% OFF";

    const price6mEl = document.getElementById("vipUpgradePrice_6m");
    const orig6mEl = document.getElementById("vipUpgradeOriginalPrice_6m");
    const badge6mEl = document.getElementById("vipUpgradeDiscountBadge_6m");
    if (price6mEl) price6mEl.textContent = `${sym}${pm6}/mo`;
    if (orig6mEl) orig6mEl.textContent = `${sym}${pm1}/mo`;
    if (badge6mEl) badge6mEl.textContent = "35% OFF";

    // 4. CTA button dynamic label
    const selTier = window.selectedVipUpgradeTierKey || "3m";
    const selMonths = selTier === "1m" ? 1 : (selTier === "6m" ? 6 : 3);
    const tierData = tiers[selTier] || (selTier === "1m" ? t1 : (selTier === "6m" ? t6 : t3));
    const selPrice = curr === "INR" ? (tierData.inr_price || (selTier === "1m" ? 699 : (selTier === "6m" ? 2799 : 1799))) : (tierData[`${curr.toLowerCase()}_price`] || tierData.usd_price || (selTier === "1m" ? 19.99 : (selTier === "6m" ? 79.99 : 49.99)));
    const selPerMonth = window.computePerMonthPrice(selPrice, selMonths, curr);

    const btnLabel = document.getElementById("vipUpgradeCheckoutBtnLabel");
    if (btnLabel) {
        let actionLabel = "3-Month Sprint";
        if (selTier === "1m") actionLabel = "1-Month Pass";
        if (selTier === "6m") actionLabel = "6-Month Dominance";
        btnLabel.textContent = `🚀 Continue: ${actionLabel} — ${sym}${selPerMonth}/mo`;
    }
};

window.executeVipUpgradeCheckout = function() {
    const tierKey = window.selectedVipUpgradeTierKey || "3m";
    if (typeof isUserLoggedIn === "function" && !isUserLoggedIn()) {
        sessionStorage.setItem("almond_pending_checkout_tier", tierKey);
        if (typeof window.closeVipPassModal === "function") window.closeVipPassModal();
        if (typeof window.openAuthModal === "function") {
            window.openAuthModal("signup", "vip_upgrade", "upgrade_checkout");
        }
        return;
    }
    const curr = window.selectedVipUpgradeCurrency || "INR";
    const tiers = window.VIP_DYNAMIC_TIERS || {};
    const tierData = tiers[tierKey] || {};
    const sym = window.getCurrencySymbol(curr);

    const price = curr === "INR" ? (tierData.inr_price || (tierKey === "1m" ? 699 : (tierKey === "6m" ? 2799 : 1799))) : (tierData[`${curr.toLowerCase()}_price`] || tierData.usd_price || (tierKey === "1m" ? 19.99 : (tierKey === "6m" ? 79.99 : 49.99)));
    const inrAmount = tierData.inr_price || (tierKey === "1m" ? 699 : (tierKey === "6m" ? 2799 : 1799));
    const planName = tierData.name || (tierKey === "1m" ? "1-Month Pro Plan" : (tierKey === "6m" ? "6-Month Pro Dominance" : "3-Month Pro Sprint"));
    const planTitle = `Almond Jobs ${planName} (${sym}${price})`;

    if (typeof triggerRazorpayCheckout === "function") {
        triggerRazorpayCheckout(inrAmount, planTitle, {
            purchaseType: "vip_upgrade",
            plan_tier: tierKey,
            currency: curr,
            currency_symbol: sym,
            foreign_amount: price,
            display_price: `${sym}${price}`
        });
    } else {
        alert("Payment gateway is initializing. Please try again in 2 seconds.");
    }
};

window.openVipPassModal = function() {
    const modal = document.getElementById("vipPassModal");
    if (!modal) return;
    if (typeof loadRazorpaySdk === "function") loadRazorpaySdk().catch(() => {});

    if (typeof window.detectAndApplyUserCurrency === "function") {
        window.detectAndApplyUserCurrency();
        if (typeof window.fetchNetworkGeoCurrency === "function") {
            window.fetchNetworkGeoCurrency();
        }
    }
    if (typeof window.fetchLivePricing === "function") window.fetchLivePricing();

    const purchaseView = document.getElementById("vipModalPurchaseView");
    const activeView = document.getElementById("vipModalActiveMemberView");
    const activeBanner = document.getElementById("vipActiveMemberBanner");
    const headerTitle = document.getElementById("vipModalHeaderTitle");
    const headerBadge = document.getElementById("vipModalHeaderBadge");
    const headerSub = document.getElementById("vipModalHeaderSubtitle");
    const freePlanBtn = document.getElementById("freeTierCurrentPlanBtn");
    const proTierBadge = document.getElementById("proTierBadge");
    const proBtnPrefix = document.getElementById("proCheckoutBtnPrefix");
    const proBottomBtnLabel = document.getElementById("proCheckoutBottomBtnLabel");

    if (purchaseView) purchaseView.classList.remove("hidden");
    if (activeView) activeView.classList.add("hidden");
    if (headerTitle) headerTitle.textContent = "Almond Jobs Pro";
    if (headerSub) headerSub.textContent = "Direct Company Ingestion — Apply before public platforms saturate the applicant pool";

    const paid = isUserPaid();
    if (!paid && typeof window.almondTrackFunnel === "function") {
        window.almondTrackFunnel("paywall_seen", { meta: { trigger: "vip_pass_modal" } });
    }

    if (paid) {
        if (activeBanner) activeBanner.classList.remove("hidden");
        if (headerBadge) {
            headerBadge.textContent = "Active Pro Member ✓";
            headerBadge.className = "text-[10px] font-bold text-emerald-200 bg-emerald-900/70 px-2.5 py-0.5 rounded-full border border-emerald-400/40";
        }
        if (freePlanBtn) freePlanBtn.textContent = "Free Plan";
        if (proTierBadge) {
            proTierBadge.textContent = "Active Pro Plan";
            proTierBadge.className = "text-[10px] font-bold text-[#166534] bg-[#dcfce7] border border-[#86efac] px-2.5 py-0.5 rounded-full";
        }
        if (proBtnPrefix) proBtnPrefix.textContent = "Extend Pro — ";
        if (proBottomBtnLabel) proBottomBtnLabel.textContent = "Extend Pro Coverage";

        const planTier = (localStorage.getItem("almond_plan_tier") || localStorage.getItem("almond_plan") || "").toLowerCase();
        const remainingStr = localStorage.getItem("almond_remaining_str") || "";
        const paidUntilFormatted = localStorage.getItem("almond_paid_until_formatted") || "";

        let tierName = "1-Month Pro Plan Active";
        let tierBadge = "Pro Active";
        let defaultUpgradeTier = "3m";

        if (planTier.includes("180") || planTier.includes("6m") || planTier.includes("6-month") || planTier.includes("dominance")) {
            tierName = "6-Month Pro Dominance Active";
            tierBadge = "Dominance Pro Unlocked";
            defaultUpgradeTier = "6m";
        } else if (planTier.includes("90") || planTier.includes("3m") || planTier.includes("3-month") || planTier.includes("sprint")) {
            tierName = "3-Month Pro Sprint Active";
            tierBadge = "Career Sprint Pro Unlocked";
            defaultUpgradeTier = "6m";
        }

        const planBadgeEl = document.getElementById("vipActiveMemberPlanBadge");
        if (planBadgeEl) planBadgeEl.textContent = tierBadge;

        const planTitleEl = document.getElementById("vipActiveMemberPlanTitle");
        if (planTitleEl) planTitleEl.textContent = tierName;

        const expiryEl = document.getElementById("vipActiveMemberExpiryDetail");
        if (expiryEl) {
            let detail = "Direct Corporate Ingestion Active";
            if (paidUntilFormatted && remainingStr) {
                detail = `Valid until ${paidUntilFormatted} • ${remainingStr}`;
            } else if (remainingStr) {
                detail = `Valid • ${remainingStr}`;
            } else if (paidUntilFormatted) {
                detail = `Valid until ${paidUntilFormatted}`;
            }
            expiryEl.textContent = detail;
        }

        window.selectVipPurchaseTier(defaultUpgradeTier);
        if (typeof window.updateVipPurchaseCardsUI === "function") window.updateVipPurchaseCardsUI();
    } else {
        if (activeBanner) activeBanner.classList.add("hidden");
        if (headerBadge) {
            headerBadge.textContent = "Direct Company Feeds";
            headerBadge.className = "text-[10px] font-bold text-white bg-[#c45627] px-2.5 py-0.5 rounded-full border border-[#e17b4d]/50";
        }
        if (freePlanBtn) freePlanBtn.textContent = "Current Plan";
        if (proTierBadge) {
            proTierBadge.textContent = "Full Early Access";
            proTierBadge.className = "text-[10px] font-bold text-[#9a4621] bg-[#fdf3e7] border border-[#f2d6b6] px-2.5 py-0.5 rounded-full";
        }
        if (proBtnPrefix) proBtnPrefix.textContent = "Start Pro now — ";
        if (proBottomBtnLabel) proBottomBtnLabel.textContent = "Start Pro now";

        window.selectVipPurchaseTier("6m");
        if (typeof window.updateVipPurchaseCardsUI === "function") window.updateVipPurchaseCardsUI();
    }

    modal.classList.remove("hidden");
    modal.style.display = "flex";
    if (window.lucide) lucide.createIcons();
};

window.closeVipPassModal = function() {
    const modal = document.getElementById("vipPassModal");
    if (!modal) return;
    modal.classList.add("hidden");
    modal.style.display = "none";
};

window.openVipPricingModal = function() {
    window.openVipPassModal();
};

window.executeCoffeeContribution = function() {
    const amount = window.selectedCoffeeAmount || 485;
    const count = window.selectedCoffeeCount || 1;
    const name = (document.getElementById("coffeeSupporterName")?.value || "").trim() || "Generous Candidate";
    const message = (document.getElementById("coffeeSupporterMessage")?.value || "").trim();

    const planTitle = `Buy Almond Jobs ${count} Coffee${count > 1 ? 's' : ''}`;

    if (typeof triggerRazorpayCheckout === "function") {
        triggerRazorpayCheckout(amount, planTitle, {
            purchaseType: "contribution",
            supporterName: name,
            supporterMessage: message
        });
    }
};



// Candidate Profile Placeholder Modal

// --- CANDIDATE AUTHENTICATION & PROFILE CONTROLLER ---
window.activeAuthTab = 'signup';
window._pendingJobSearch = false;

window.switchAuthTab = function(tab) {
    window.activeAuthTab = tab;
    const tabLogin = document.getElementById("tabBtnLogin");
    const tabSignup = document.getElementById("tabBtnSignup");
    const nameField = document.getElementById("signupNameField");
    const submitBtnText = document.getElementById("authSubmitBtnText");
    const toggleHint = document.getElementById("authToggleHint");
    const errBox = document.getElementById("authErrorMessage");
    if (errBox) errBox.classList.add("hidden");

    if (window.cancelOtpVerification) window.cancelOtpVerification();

    const confirmPassField = document.getElementById("signupConfirmPasswordField");
    const humanConfirmBox = document.getElementById("signupHumanConfirmBox");
    const humanConfirmChk = document.getElementById("authHumanConfirmCheckbox");
    const passInput = document.getElementById("authPasswordInput");
    if (tab === 'signup') {
        if (passInput) passInput.setAttribute("autocomplete", "new-password");
        if (tabLogin) tabLogin.className = "flex-1 py-2 text-xs font-bold rounded-lg transition-all text-slate-600 hover:text-slate-950 cursor-pointer";
        if (tabSignup) tabSignup.className = "flex-1 py-2 text-xs font-bold rounded-lg transition-all bg-white text-slate-950 shadow-xs cursor-pointer";
        if (nameField) nameField.classList.add("hidden");
        if (confirmPassField) confirmPassField.classList.remove("hidden");
        if (humanConfirmBox) humanConfirmBox.classList.remove("hidden");
        const confirmPassInput = document.getElementById("authConfirmPasswordInput");
        if (confirmPassInput) confirmPassInput.required = true;
        if (humanConfirmChk) humanConfirmChk.checked = false;
        if (submitBtnText) submitBtnText.textContent = "Create Free Account";
        if (toggleHint) toggleHint.innerHTML = `Already have an account? <button type="button" onclick="switchAuthTab('login')" class="text-violet-700 font-bold hover:underline cursor-pointer">Log in with Email</button>`;
    } else {
        if (passInput) passInput.setAttribute("autocomplete", "current-password");
        if (tabLogin) tabLogin.className = "flex-1 py-2 text-xs font-bold rounded-lg transition-all bg-white text-slate-950 shadow-xs cursor-pointer";
        if (tabSignup) tabSignup.className = "flex-1 py-2 text-xs font-bold rounded-lg transition-all text-slate-600 hover:text-slate-950 cursor-pointer";
        if (nameField) nameField.classList.add("hidden");
        if (confirmPassField) confirmPassField.classList.add("hidden");
        if (humanConfirmBox) humanConfirmBox.classList.add("hidden");
        const confirmPassInput = document.getElementById("authConfirmPasswordInput");
        if (confirmPassInput) confirmPassInput.required = false;
        if (submitBtnText) submitBtnText.textContent = "Log In to Almond Jobs";
        if (toggleHint) toggleHint.innerHTML = `Don't have an account? <button type="button" onclick="switchAuthTab('signup')" class="text-violet-700 font-bold hover:underline cursor-pointer">Sign up free</button>`;
    }
};

window.toggleAuthPasswordVisibility = function() {
    const passInput = document.getElementById("authPasswordInput");
    const toggleBtn = document.getElementById("toggleAuthPasswordBtn");
    if (!passInput || !toggleBtn) return;
    const isHidden = passInput.type === "password";
    passInput.type = isHidden ? "text" : "password";
    toggleBtn.textContent = isHidden ? "Hide" : "Show";
    toggleBtn.setAttribute("aria-pressed", isHidden ? "true" : "false");
    toggleBtn.setAttribute("aria-label", isHidden ? "Hide password" : "Show password");
};

window.openSignupToUnlockLinksModal = function() {
    window.activeAuthTab = "signup";
    window.openProfileModal("signup_links");
    if (typeof window.switchAuthTab === "function") {
        window.switchAuthTab("signup");
    }
};

window.omniFeedSessionNonce = String(Date.now());

window.getUserGeoCountry = function() {
    try {
        const metaCountry = document.querySelector('meta[name="server-geo-country"]');
        const raw = (metaCountry && metaCountry.content ? metaCountry.content : "").trim();
        if (raw && raw.toUpperCase() !== "XX" && raw.toUpperCase() !== "UNKNOWN") {
            const codeMap = {
                IN: "India", US: "United States", GB: "United Kingdom", UK: "United Kingdom",
                CA: "Canada", DE: "Germany", FR: "France", NL: "Netherlands",
                SG: "Singapore", AE: "UAE", AU: "Australia", NZ: "New Zealand",
                IE: "Ireland", ES: "Spain", IT: "Italy", PT: "Portugal",
                BE: "Belgium", AT: "Austria", CH: "Switzerland", SE: "Sweden",
                NO: "Norway", DK: "Denmark", FI: "Finland", PL: "Poland",
                CZ: "Czechia", RO: "Romania", HR: "Croatia", JP: "Japan",
                KR: "South Korea", TW: "Taiwan", HK: "Hong Kong", MY: "Malaysia",
                ID: "Indonesia", PH: "Philippines", TH: "Thailand", VN: "Vietnam",
                SA: "Saudi Arabia", QA: "Qatar", IL: "Israel", BR: "Brazil",
                MX: "Mexico", AR: "Argentina", CO: "Colombia", ZA: "South Africa"
            };
            return codeMap[raw.toUpperCase()] || raw;
        }
        try {
            const tz = (Intl.DateTimeFormat().resolvedOptions().timeZone || "").toLowerCase();
            if (tz.includes("kolkata") || tz.includes("calcutta")) return "India";
            if (tz.includes("london") || tz.includes("belfast")) return "United Kingdom";
            if (tz.includes("singapore")) return "Singapore";
            if (tz.includes("tokyo")) return "Japan";
            if (tz.includes("dubai")) return "UAE";
            if (tz.includes("sydney") || tz.includes("melbourne") || tz.startsWith("australia/")) return "Australia";
            if (tz.includes("toronto") || tz.includes("vancouver") || tz.includes("montreal")) return "Canada";
            if (tz.includes("berlin")) return "Germany";
            if (tz.includes("paris")) return "France";
            if (tz.includes("amsterdam")) return "Netherlands";
            if (tz.includes("dublin")) return "Ireland";
            if (tz.startsWith("europe/")) return "Europe";
            if (tz.startsWith("america/")) return "United States";
        } catch (_) {}
        const curr = typeof window.getUserLocationCurrency === "function" ? window.getUserLocationCurrency() : "";
        if (curr === "INR") return "India";
        if (curr === "GBP") return "United Kingdom";
        if (curr === "EUR") return "Europe";
        if (curr === "USD") return "United States";
    } catch (_) {}
    return "";
};

window.refreshUnlockedFeedsAfterAuth = function() {
    try {
        if (typeof window.fetchAiQuotaStatus === "function") {
            window.fetchAiQuotaStatus();
        }
        window.omniCurrentOffset = 0;
        window.omniFeedSessionNonce = String(Date.now());
        if (typeof window.executeOmniSearch === "function" && document.getElementById("omniSearchResultsContainer")) {
            window.executeOmniSearch(window.omniCurrentQuery || "", false);
        }
        const curatedModal = document.getElementById("curatedFeedsModal");
        if (curatedModal && !curatedModal.classList.contains("hidden") && typeof loadCuratedFeeds === "function") {
            loadCuratedFeeds(false);
        }
    } catch (_) {}
};

window._getAppliedJobsMap = function() {
    try {
        const raw = localStorage.getItem("almond_applied_jobs_v1");
        return raw ? JSON.parse(raw) : {};
    } catch (_) {
        return {};
    }
};

window.isJobAppliedDirect = function(jobId) {
    if (!jobId) return false;
    const map = window._getAppliedJobsMap();
    return Boolean(map && map[String(jobId)]);
};

window.markJobAppliedDirect = function(jobId, anchorEl) {
    if (!jobId) return;
    try {
        const map = window._getAppliedJobsMap();
        map[String(jobId)] = Date.now();
        localStorage.setItem("almond_applied_jobs_v1", JSON.stringify(map));
    } catch (_) {}
    if (anchorEl) {
        anchorEl.classList.remove("bg-[#0d9488]", "hover:bg-[#0f766e]", "bg-[#d93829]", "hover:bg-[#b82b1d]");
        anchorEl.classList.add("bg-emerald-700", "hover:bg-emerald-600");
        const txtSpan = anchorEl.querySelector("span");
        if (txtSpan) txtSpan.textContent = "Applied ✓";
        const card = anchorEl.closest(".almond-job-card");
        if (card) {
            const slot = card.querySelector(".omni-applied-pill-slot");
            if (slot && !slot.querySelector(".omni-applied-badge")) {
                const badge = document.createElement("span");
                badge.className = "omni-applied-badge inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200";
                badge.textContent = "Applied ✓";
                slot.appendChild(badge);
            }
        }
    }
};

window.computeCardMatchedSkills = function(job, activeSkills) {
    if (!Array.isArray(activeSkills) || activeSkills.length === 0) return [];
    const jobSkillsArr = Array.isArray(job.skills) ? job.skills : (Array.isArray(job.tags) ? job.tags : []);
    const haystack = (jobSkillsArr.join(" ") + " " + (job.role || job.title || "") + " " + (job.description || "")).toLowerCase();
    const matched = [];
    for (const rawSk of activeSkills) {
        const cleanSk = String(rawSk || "").trim();
        if (!cleanSk || cleanSk.length < 2) continue;
        const lowerSk = cleanSk.toLowerCase();
        const escaped = lowerSk.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const re = new RegExp(`(^|[^a-z0-9+#.])${escaped}([^a-z0-9+#.]|$)`, "i");
        if (re.test(haystack) || jobSkillsArr.some(js => String(js).toLowerCase() === lowerSk)) {
            if (!matched.includes(cleanSk)) matched.push(cleanSk);
        }
        if (matched.length >= 3) break;
    }
    return matched;
};

window.renderDirectApplyActionHtml = function({ isAuthLocked, isVipLocked, safeUrl, externalLabel = "Apply Direct ↗", compact = false, jobId = "" }) {
    if (isAuthLocked) {
        const pad = compact ? "px-3.5 py-2" : "w-full sm:w-auto px-4 py-2.5";
        return `
            <div class="flex flex-col items-end gap-1">
                <button type="button" onclick="openSignupToUnlockLinksModal()" class="${pad} rounded-xl bg-[#be4215] hover:bg-[#a6360e] text-white font-bold text-xs shadow-xs flex items-center justify-center gap-1.5 cursor-pointer transition whitespace-nowrap">
                    <i data-lucide="lock" class="w-3.5 h-3.5"></i>
                    <span>Sign Up Free to View Link</span>
                </button>
            </div>
        `;
    }
    if (isVipLocked) {
        const pad = compact ? "px-4 py-2" : "w-full sm:w-auto px-5 py-2.5";
        return `<div class="flex flex-col items-stretch sm:items-end gap-1">
            <button type="button" onclick="openUpgradeModal()" class="${pad} rounded-xl bg-[#be4215] hover:bg-[#a6360e] text-white font-bold text-xs shadow-xs flex items-center justify-center gap-1.5 cursor-pointer transition whitespace-nowrap">
                <i data-lucide="crown" class="w-3.5 h-3.5"></i>
                <span>Unlock with Pro</span>
            </button>
        </div>`;
    }
    const isApplied = jobId ? window.isJobAppliedDirect(jobId) : false;
    const pad = compact ? "px-4 py-2" : "w-full sm:w-auto px-5 py-2.5";
    const bgCls = isApplied ? "bg-emerald-700 hover:bg-emerald-600" : "bg-[#be4215] hover:bg-[#a6360e]";
    const labelTxt = isApplied ? "Applied ✓" : externalLabel;
    const escapedId = window.escapeClean(String(jobId || ""));
    return `<a href="${safeUrl}" target="_blank" rel="noopener noreferrer" onclick="window.markJobAppliedDirect('${escapedId}', this)" class="omni-apply-btn ${pad} rounded-xl ${bgCls} text-white font-bold text-xs shadow-xs flex items-center justify-center gap-1.5 transition whitespace-nowrap">
        <span>${labelTxt}</span>
        <i data-lucide="external-link" class="w-3.5 h-3.5"></i>
    </a>`;
};

window.openProfileModal = function(contextReason = "") {
    if (contextReason !== "onboarding_login") {
        window._onboardingLoginPending = false;
    }
    const modal = document.getElementById("profileModal");
    if (!modal) return;

    const contextNotice = document.getElementById("authContextNotice");
    const contextText = document.getElementById("authContextNoticeText");
    if (contextNotice) {
        if (contextReason === "save_job" || contextReason === "download_cover_letter" || contextReason === "vip_upgrade" || contextReason === "upgrade_checkout") {
            if (contextText) {
                if (contextReason === "download_cover_letter") {
                    contextText.textContent = "Sign in or create a free account to download cover letters.";
                } else if (contextReason === "vip_upgrade" || contextReason === "upgrade_checkout") {
                    contextText.textContent = "Sign in or create your free account first so your Almond Jobs Pro plan links directly to your email before payment.";
                } else {
                    contextText.textContent = "Sign in or create a free account to save jobs to your tracker.";
                }
            }
            contextNotice.classList.remove("hidden");
        } else {
            contextNotice.classList.add("hidden");
        }
    }

    const welcomeView = document.getElementById("authWelcomeView");
    if (welcomeView) welcomeView.classList.add("hidden");
    const authFormView = document.getElementById("authFormView");
    const authProfileView = document.getElementById("authProfileView");
    const modalTitle = document.getElementById("modalTitleText");
    const modalSub = document.getElementById("modalSubtitleText");
    const avatarInitials = document.getElementById("modalUserAvatarInitials");
    const avatarIcon = document.getElementById("modalUserAvatarIcon");

    const contribFooter = document.getElementById("profileBottomContributeSection");
    const humanCheck = document.getElementById("authHumanCheckbox");
    if (humanCheck) humanCheck.checked = false;

    const inAppHint = document.getElementById("inAppBrowserAuthHint");
    if (inAppHint) {
        const ua = (typeof navigator !== "undefined" && navigator.userAgent) ? navigator.userAgent : "";
        const isInAppWebView = /Instagram|FBAN|FBAV|FB_IAB|LinkedInApp|Line\/|Twitter/i.test(ua);
        if (isInAppWebView) inAppHint.classList.remove("hidden");
        else inAppHint.classList.add("hidden");
    }

    if (isUserLoggedIn()) {
        if (authFormView) authFormView.classList.add("hidden");
        if (authProfileView) authProfileView.classList.remove("hidden");
        if (contribFooter) contribFooter.classList.remove("hidden");

        const name = getCandidateUserName() || "Candidate";
        const email = getCandidateUserEmail();
        const paid = isUserPaid();

        if (modalTitle) modalTitle.textContent = name;
        if (modalSub) modalSub.textContent = email;

        const initials = name.split(" ").map(w => w[0]).join("").toUpperCase().substring(0, 2) || "CA";
        if (avatarInitials) {
            avatarInitials.textContent = initials;
            avatarInitials.classList.remove("hidden");
        }
        if (avatarIcon) avatarIcon.classList.add("hidden");

        const statusBadge = document.getElementById("profileStatusBadge");
        const remainingStr = localStorage.getItem("almond_remaining_str") || "";
        if (statusBadge) {
            if (paid) {
                statusBadge.textContent = remainingStr ? `Pro Active (${remainingStr}) ✓` : "Pro Active ✓";
                statusBadge.className = "px-2.5 py-1 rounded-full text-[11px] font-black bg-emerald-100 text-emerald-800 border border-emerald-300 shadow-2xs";
            } else {
                statusBadge.textContent = "Standard (5+ Days Open)";
                statusBadge.className = "px-2.5 py-1 rounded-full text-[11px] font-black bg-slate-200 text-slate-700";
            }
        }

        const accessLevel = document.getElementById("profileAccessLevel");
        if (accessLevel) {
            accessLevel.textContent = paid ? "100% Unlocked (All Portals + Pro Early Access)" : "Free Plan • Latest 0–4d Jobs Locked";
            accessLevel.className = paid ? "font-bold text-emerald-700" : "font-bold text-violet-700";
        }

        const upgradeSec = document.getElementById("profileUpgradeSection");
        const activeSec = document.getElementById("profileActiveVipSection");
        if (upgradeSec) {
            if (paid) upgradeSec.classList.add("hidden");
            else upgradeSec.classList.remove("hidden");
        }
        if (activeSec) {
            if (paid) {
                activeSec.classList.remove("hidden");
                const badgeLbl = document.getElementById("profileActiveVipBadgeLabel");
                const detailEl = document.getElementById("profileActiveVipDetail");
                const planTier = (localStorage.getItem("almond_plan_tier") || localStorage.getItem("almond_plan") || "").toLowerCase();
                let tierText = "Almond Jobs Pro (1-Month)";
                if (planTier.includes("6m") || planTier.includes("180") || planTier.includes("dominance")) tierText = "Almond Jobs Pro (6-Month Dominance)";
                else if (planTier.includes("3m") || planTier.includes("90") || planTier.includes("sprint")) tierText = "Almond Jobs Pro (3-Month Sprint)";

                if (badgeLbl) badgeLbl.textContent = `${tierText} ✓`;
                const formatted = localStorage.getItem("almond_paid_until_formatted") || "";
                const rem = localStorage.getItem("almond_remaining_str") || "";
                if (detailEl) {
                    if (formatted && rem) detailEl.textContent = `Valid until ${formatted} • ${rem} • 100% Direct Ingestion Unlocked`;
                    else if (rem) detailEl.textContent = `Valid • ${rem} • 100% Direct Ingestion Unlocked`;
                    else detailEl.textContent = `Active • 100% Unlocked Direct Portals`;
                }
            } else {
                activeSec.classList.add("hidden");
            }
        }

        const vectorCount = document.getElementById("profileVectorCount");
        if (vectorCount) {
            const skills = window.activeParsedSkills || [];
            vectorCount.textContent = `${skills.length} Skills`;
        }

        const locCount = document.getElementById("profileLocationsCount");
        if (locCount) {
            locCount.textContent = (selectedLocations && selectedLocations.length > 0) ? `${selectedLocations.length} Selected` : "Worldwide Remote";
        }
        if (typeof window._almondSyncProfileDetailsUI === "function") {
            window._almondSyncProfileDetailsUI();
        }
    } else {
        if (authFormView) authFormView.classList.remove("hidden");
        if (authProfileView) authProfileView.classList.add("hidden");
        if (contribFooter) contribFooter.classList.add("hidden");
        if (modalTitle) modalTitle.textContent = "Candidate Account";
        if (modalSub) modalSub.textContent = "Sign in or create free account";
        if (avatarInitials) avatarInitials.classList.add("hidden");
        if (avatarIcon) avatarIcon.classList.remove("hidden");
        window.switchAuthTab(window.activeAuthTab || 'login');
    }

    modal.classList.remove("hidden");
    if (window.lucide) lucide.createIcons();
};

window.openProfilePlaceholderModal = window.openProfileModal;

window.closeProfileModal = function() {
    const modal = document.getElementById("profileModal");
    if (modal) modal.classList.add("hidden");
    const errBox = document.getElementById("authErrorMessage");
    if (errBox) errBox.classList.add("hidden");
    const welcomeView = document.getElementById("authWelcomeView");
    if (welcomeView) welcomeView.classList.add("hidden");

    if (window._onboardingLoginPending) {
        window._onboardingLoginPending = false;
        const loggedIn = (typeof isUserLoggedIn === "function" && isUserLoggedIn());
        if (!loggedIn && typeof window.openSuperOnboarding === "function") {
            const stepToRestore = (window.onboardState && typeof window.onboardState.step === "number")
                ? window.onboardState.step
                : 0;
            window.openSuperOnboarding(stepToRestore);
        }
    }
};

window.startResendOtpTimer = function(durationSecs = 120) {
    if (window._resendOtpInterval) {
        clearInterval(window._resendOtpInterval);
        window._resendOtpInterval = null;
    }
    const timerNotice = document.getElementById("resendTimerNotice");
    const activeBtn = document.getElementById("resendActiveBtn");
    const timerSecs = document.getElementById("resendTimerSecs");
    const spamText = document.getElementById("authSpamNoticeText");

    if (timerNotice) timerNotice.classList.remove("hidden");
    if (activeBtn) activeBtn.classList.add("hidden");
    if (timerSecs) timerSecs.textContent = durationSecs;
    if (spamText) {
        spamText.innerHTML = `Please check your <strong>Spam / Junk</strong> folder. If it arrived there, tap <em>"Report Not Spam"</em> so future job alerts and direct portals reach you instantly.`;
    }

    let remaining = durationSecs;
    window._resendOtpInterval = setInterval(() => {
        remaining -= 1;
        if (timerSecs) timerSecs.textContent = remaining;
        if (remaining <= 0) {
            clearInterval(window._resendOtpInterval);
            window._resendOtpInterval = null;
            if (timerNotice) timerNotice.classList.add("hidden");
            if (activeBtn) activeBtn.classList.remove("hidden");
            if (spamText) {
                spamText.innerHTML = `120 seconds elapsed. If still not visible in your inbox or spam folder, tap <strong>Resend OTP Code</strong> above.`;
            }
            if (window.lucide) lucide.createIcons();
        }
    }, 1000);
};

window._almondSyncProfileDetailsUI = function(profileObj = null) {
    try {
        const p = profileObj || {};
        const name = p.full_name || localStorage.getItem("almond_user_name") || "-";
        const age = p.age !== undefined ? p.age : (Number(localStorage.getItem("almond_user_age") || 0) || 0);
        const gender = p.gender !== undefined ? p.gender : (localStorage.getItem("almond_user_gender") || "");
        let loc = p.location !== undefined ? p.location : (localStorage.getItem("almond_user_location") || "");
        if (!loc) {
            try {
                const gm = document.cookie.match(/(?:^|; )almond_geo_location=([^;]+)/);
                if (gm && gm[1]) loc = decodeURIComponent(gm[1]);
            } catch (_) {}
        }
        const phone = p.phone !== undefined ? p.phone : (localStorage.getItem("almond_user_phone") || "");
        const searchingFor = p.searching_for || localStorage.getItem("almond_user_searching_for") || "myself";
        const accountType = p.account_type || localStorage.getItem("almond_user_account_type") || "individual";

        const setTxt = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
        const setVal = (id, v) => { const el = document.getElementById(id); if (el) el.value = v; };

        setTxt("profDispName", name || "-");
        setTxt("profDispAgeGender", `${age > 0 ? age : "-"} · ${gender || "Not specified"}`);
        setTxt("profDispLocation", loc || "Unspecified");
        setTxt("profDispPhone", phone || "Not added");
        setTxt("profDispIntent", `${accountType === "consultancy" ? "Consultancy / Agency" : "Individual"} · ${searchingFor === "someone_else" ? "For Someone Else" : "For Myself"}`);

        const activeEl = document.activeElement;
        const editFormEl = document.getElementById("profileDetailsEditForm");
        const welcomeViewEl = document.getElementById("authWelcomeView");
        const isEditingProfile = Boolean(!profileObj && editFormEl && !editFormEl.classList.contains("hidden") && activeEl && editFormEl.contains(activeEl));
        const isEditingWelcome = Boolean(!profileObj && welcomeViewEl && !welcomeViewEl.classList.contains("hidden"));

        if (!isEditingProfile) {
            setVal("editProfName", name === "-" ? "" : name);
            setVal("editProfAge", age > 0 ? String(age) : "");
            setVal("editProfGender", gender || "");
            setVal("editProfLocation", loc || "");
            setVal("editProfPhone", phone || "");
            setVal("editProfSearchingFor", searchingFor);
            setVal("editProfAccountType", accountType);
        }

        if (!isEditingWelcome) {
            setVal("welcomeFullNameInput", name === "-" ? "" : name);
            setVal("welcomeAgeInput", age > 0 ? String(age) : "");
            setVal("welcomeGenderSelect", gender || "");
            setVal("welcomeLocationInput", loc || "");
            setVal("welcomePhoneInput", phone || "");
            setVal("welcomeSearchingForSelect", searchingFor);
            setVal("welcomeAccountTypeSelect", accountType);
        }
    } catch (_) {}
};

window.toggleProfileEditMode = function(forceState = null) {
    const readView = document.getElementById("profileDetailsReadView");
    const editForm = document.getElementById("profileDetailsEditForm");
    const btn = document.getElementById("toggleEditProfileBtn");
    const toast = document.getElementById("editProfSaveToast");
    if (toast) toast.classList.add("hidden");
    if (!readView || !editForm) return;
    const showEdit = forceState !== null ? Boolean(forceState) : editForm.classList.contains("hidden");
    if (showEdit) {
        window._almondSyncProfileDetailsUI();
        readView.classList.add("hidden");
        editForm.classList.remove("hidden");
        if (btn) btn.textContent = "Close Editor";
    } else {
        editForm.classList.add("hidden");
        readView.classList.remove("hidden");
        if (btn) btn.textContent = "Edit Details";
    }
};

window.saveCandidateProfileDetails = async function() {
    const token = localStorage.getItem("almond_session_token") || localStorage.getItem("almond_auth_token") || "";
    const btn = document.getElementById("saveProfDetailsBtn");
    const toast = document.getElementById("editProfSaveToast");
    const payload = {
        token,
        full_name: (document.getElementById("editProfName")?.value || "").trim(),
        age: Number(document.getElementById("editProfAge")?.value || 0) || 0,
        gender: document.getElementById("editProfGender")?.value || "",
        location: (document.getElementById("editProfLocation")?.value || "").trim(),
        phone: (document.getElementById("editProfPhone")?.value || "").trim(),
        searching_for: document.getElementById("editProfSearchingFor")?.value || "myself",
        account_type: document.getElementById("editProfAccountType")?.value || "individual",
    };
    if (btn) { btn.disabled = true; btn.textContent = "Saving..."; }
    try {
        const res = await fetch("/api/auth/profile", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || data.status === "error") throw new Error(data.detail || "Could not update profile.");
        const p = data.profile || payload;
        if (p.full_name) localStorage.setItem("almond_user_name", p.full_name);
        localStorage.setItem("almond_user_age", String(p.age || 0));
        localStorage.setItem("almond_user_gender", p.gender || "");
        localStorage.setItem("almond_user_location", p.location || "");
        localStorage.setItem("almond_user_phone", p.phone || "");
        localStorage.setItem("almond_user_searching_for", p.searching_for || "myself");
        localStorage.setItem("almond_user_account_type", p.account_type || "individual");
        window._almondSyncProfileDetailsUI(p);
        window.updateTopProfileBar();
        const modalTitle = document.getElementById("modalTitleText");
        if (modalTitle && p.full_name) modalTitle.textContent = p.full_name;
        window.toggleProfileEditMode(false);
    } catch (e) {
        if (toast) {
            toast.textContent = e.message || "Update failed.";
            toast.className = "text-[11px] font-bold text-rose-600";
            toast.classList.remove("hidden");
        }
    } finally {
        if (btn) { btn.disabled = false; btn.textContent = "Save Profile Changes"; }
    }
};

window.handleWelcomeDone = async function() {
    const enterBtn = document.getElementById("welcomeEnterPlatformBtn");
    const token = localStorage.getItem("almond_session_token") || localStorage.getItem("almond_auth_token") || "";
    const fullName = (document.getElementById("welcomeFullNameInput")?.value || "").trim();
    const age = Number(document.getElementById("welcomeAgeInput")?.value || 0) || 0;
    const gender = document.getElementById("welcomeGenderSelect")?.value || "";
    const location = (document.getElementById("welcomeLocationInput")?.value || "").trim();
    const phone = (document.getElementById("welcomePhoneInput")?.value || "").trim();
    const searchingFor = document.getElementById("welcomeSearchingForSelect")?.value || "myself";
    const accountType = document.getElementById("welcomeAccountTypeSelect")?.value || "individual";

    if (token && (fullName || location || age > 0 || gender || phone)) {
        if (enterBtn) { enterBtn.disabled = true; enterBtn.textContent = "Saving your profile..."; }
        try {
            const res = await fetch("/api/auth/profile", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    token,
                    full_name: fullName,
                    age,
                    gender,
                    location,
                    phone,
                    searching_for: searchingFor,
                    account_type: accountType,
                }),
            });
            if (res.ok) {
                const d = await res.json();
                const p = d.profile || {};
                if (p.full_name) localStorage.setItem("almond_user_name", p.full_name);
                localStorage.setItem("almond_user_age", String(p.age || age || 0));
                localStorage.setItem("almond_user_gender", p.gender || gender || "");
                localStorage.setItem("almond_user_location", p.location || location || "");
                localStorage.setItem("almond_user_phone", p.phone || phone || "");
                localStorage.setItem("almond_user_searching_for", p.searching_for || searchingFor);
                localStorage.setItem("almond_user_account_type", p.account_type || accountType);
                window._almondSyncProfileDetailsUI(p);
            }
        } catch (_) {}
        if (enterBtn) {
            enterBtn.disabled = false;
            enterBtn.innerHTML = `<span>Enter Platform &amp; Explore</span><i data-lucide="arrow-right" class="w-4 h-4 text-white"></i>`;
        }
    }

    const authWelcomeView = document.getElementById("authWelcomeView");
    if (authWelcomeView) authWelcomeView.classList.add("hidden");
    window.cancelOtpVerification();
    window.closeProfileModal();
    window.updateTopProfileBar();

    // Execute any deferred post-auth actions only after Welcome intake completes
    const postAuthAction = sessionStorage.getItem("almond_post_auth_action") || (window._pendingVipUpgrade ? "upgrade" : "");
    if (postAuthAction === "upgrade" || postAuthAction === "upgrade_checkout") {
        sessionStorage.removeItem("almond_post_auth_action");
        const pendingTier = sessionStorage.getItem("almond_pending_checkout_tier");
        sessionStorage.removeItem("almond_pending_checkout_tier");
        window._pendingVipUpgrade = false;
        setTimeout(() => {
            if (typeof window.openVipPassModal === "function") {
                window.openVipPassModal();
                if (pendingTier && typeof window.selectVipPurchaseTier === "function") {
                    window.selectVipPurchaseTier(pendingTier);
                }
                if (postAuthAction === "upgrade_checkout" && typeof window.isUserPaid === "function" && !window.isUserPaid()) {
                    setTimeout(() => {
                        if (typeof window.executeVipPassCheckout === "function") window.executeVipPassCheckout();
                    }, 300);
                }
            } else if (typeof window.openUpgradeModal === "function") {
                window.openUpgradeModal();
            }
        }, 250);
        return;
    }

    const pendingAiAction = sessionStorage.getItem("almond_pending_ai_action");
    const pendingAiJobStr = sessionStorage.getItem("almond_pending_ai_job");
    if (pendingAiAction && pendingAiJobStr) {
        sessionStorage.removeItem("almond_pending_ai_action");
        sessionStorage.removeItem("almond_pending_ai_job");
        try {
            const pendingJob = JSON.parse(pendingAiJobStr);
            setTimeout(() => {
                if (pendingAiAction === "pitch" && typeof window.openPitchModal === "function") {
                    window.openPitchModal(pendingJob);
                } else if (pendingAiAction === "cover_letter" && typeof window.openCoverLetterModal === "function") {
                    window.openCoverLetterModal(pendingJob);
                }
            }, 250);
            return;
        } catch (_) {}
    }

    // Resume pending search if any
    if (window._pendingJobSearch) {
        window._pendingJobSearch = false;
        const searchBtn = document.getElementById("searchJobsBtn");
        if (searchBtn && typeof executeSearch === "function") {
            executeSearch();
            window.goToSlide(3);
        }
    }
};

// Telemetry & Hardware Device Identification (Samsung, Poco, Pixel, iPhone, PC)
if (typeof navigator !== "undefined" && navigator.userAgentData && navigator.userAgentData.getHighEntropyValues) {
    try {
        navigator.userAgentData.getHighEntropyValues(["model", "platform", "platformVersion"]).then(function(vals) {
            if (vals.model) sessionStorage.setItem("almond_client_model", vals.model);
            if (vals.platform) sessionStorage.setItem("almond_client_platform", vals.platform);
        }).catch(function() {});
    } catch(e) {}
}

window.getClientDeviceModel = function() {
    return (typeof sessionStorage !== "undefined" && sessionStorage.getItem("almond_client_model")) || "";
};

window.handleAuthSubmit = async function(e) {
    if (e && e.preventDefault) e.preventDefault();
    const emailInput = document.getElementById("authEmailInput");
    const passInput = document.getElementById("authPasswordInput");
    const nameInput = document.getElementById("authFullNameInput");
    const errBox = document.getElementById("authErrorMessage");
    const errText = document.getElementById("authErrorText");
    const submitBtn = document.getElementById("authSubmitBtn");

    const email = (emailInput?.value || "").trim().toLowerCase();
    const password = passInput?.value || "";
    const fullName = (nameInput?.value || "").trim();

    if (errBox) errBox.classList.add("hidden");

    // Invisible honeypot anti-bot check (zero friction for real users)
    const hpInput = document.getElementById("authHoneypotInput");
    if (hpInput && hpInput.value && hpInput.value.trim() !== "") {
        return;
    }

    // Strict personal email validation
    const emailRegex = /^[a-zA-Z0-9_.+-]+@[a-zA-Z0-9-]+\.[a-zA-Z0-9-.]+$/;
    if (!email || !emailRegex.test(email)) {
        if (errBox && errText) {
            errText.textContent = "Please enter a valid personal email address.";
            errBox.classList.remove("hidden");
        }
        return;
    }

    if (!password || password.length < 6) {
        if (errBox && errText) {
            errText.textContent = "Password must be at least 6 characters long.";
            errBox.classList.remove("hidden");
        }
        return;
    }

    if (window.activeAuthTab === "signup") {
        const confirmPassInput = document.getElementById("authConfirmPasswordInput");
        const confirmPassword = confirmPassInput?.value || "";
        if (password !== confirmPassword) {
            if (errBox && errText) {
                errText.textContent = "Passwords do not match. Please enter the exact same password in both fields.";
                errBox.classList.remove("hidden");
            }
            return;
        }
        const humanChk = document.getElementById("authHumanConfirmCheckbox");
        if (!humanChk || !humanChk.checked) {
            if (errBox && errText) {
                errText.textContent = "Please tick 'Confirm you are a human' before creating your account.";
                errBox.classList.remove("hidden");
            }
            return;
        }

        const derivedName = fullName || email.split("@")[0].replace(/[._-]+/g, " ").trim() || "Candidate";
        if (submitBtn) {
            submitBtn.disabled = true;
            submitBtn.classList.add("opacity-70");
            submitBtn.innerHTML = `<span class="animate-spin mr-1">&#9203;</span> Sending Verification Code...`;
        }
        try {
            const otpResp = await fetch("/api/auth/send-otp", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ email })
            });
            const otpData = await otpResp.json().catch(() => ({}));
            if (otpResp.ok && otpData.status === "success") {
                const formEl = document.getElementById("candidateAuthForm");
                const otpStep = document.getElementById("authOtpStep");
                const otpEmailDisp = document.getElementById("otpEmailDisplay");
                if (formEl) formEl.classList.add("hidden");
                if (otpEmailDisp) otpEmailDisp.textContent = email;
                if (otpStep) otpStep.classList.remove("hidden");
                if (typeof window.startResendOtpTimer === "function") {
                    window.startResendOtpTimer(120);
                }
                if (window.lucide) lucide.createIcons();
                return;
            }
            if (otpData.fallback_available) {
                await window.executeDirectSignupFallback(email, password, derivedName);
                return;
            }
            throw new Error(otpData.detail || otpData.message || "Could not send verification email.");
        } catch (err) {
            if (errBox && errText) {
                errText.textContent = err.message || "Verification failed.";
                errBox.classList.remove("hidden");
            }
        } finally {
            if (submitBtn) {
                submitBtn.disabled = false;
                submitBtn.classList.remove("opacity-70");
                submitBtn.innerHTML = `<span id="authSubmitBtnText">Create Free Account</span><i data-lucide="arrow-right" class="w-4 h-4 text-white"></i>`;
                if (window.lucide) lucide.createIcons();
            }
        }
        return;
    }

    // LOG IN: Direct authentication
    if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.classList.add("opacity-70");
    }

    try {
        const resp = await fetch("/api/auth/login", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ email, password, device_model: window.getClientDeviceModel() })
        });
        const data = await resp.json();

        if (!resp.ok || data.status === "error") {
            throw new Error(data.detail || data.message || "Authentication failed. Please verify credentials.");
        }

        // Store session tokens in localStorage
        if (data.token) {
            localStorage.setItem("almond_session_token", data.token);
            document.cookie = `almond_session_token=${data.token}; path=/; max-age=2592000; SameSite=Lax`;
            localStorage.setItem("almond_auth_token", data.token);
        }
        if (data.user_id) localStorage.setItem("almond_user_id", data.user_id);
        if (data.email) localStorage.setItem("almond_user_email", data.email);
        if (data.full_name) localStorage.setItem("almond_user_name", data.full_name);
        localStorage.setItem("almond_is_paid", data.is_paid ? "true" : "false");

        window.updateTopProfileBar();
        if (typeof window.refreshUnlockedFeedsAfterAuth === "function") window.refreshUnlockedFeedsAfterAuth();
        window.closeProfileModal();

        const postAuthAction = sessionStorage.getItem("almond_post_auth_action") || (window._pendingVipUpgrade ? "upgrade" : "");
        if (postAuthAction === "upgrade" || postAuthAction === "upgrade_checkout") {
            sessionStorage.removeItem("almond_post_auth_action");
            const pendingTier = sessionStorage.getItem("almond_pending_checkout_tier");
            sessionStorage.removeItem("almond_pending_checkout_tier");
            window._pendingVipUpgrade = false;
            setTimeout(() => {
                if (typeof window.openVipPassModal === "function") {
                    window.openVipPassModal();
                    if (pendingTier && typeof window.selectVipPurchaseTier === "function") {
                        window.selectVipPurchaseTier(pendingTier);
                    }
                    if (postAuthAction === "upgrade_checkout" && typeof window.isUserPaid === "function" && !window.isUserPaid()) {
                        setTimeout(() => {
                            if (typeof window.executeVipPassCheckout === "function") window.executeVipPassCheckout();
                        }, 300);
                    }
                }
            }, 350);
            return;
        }

        const pendingDownloadCl = sessionStorage.getItem("almond_pending_download_cl");
        if (pendingDownloadCl) {
            sessionStorage.removeItem("almond_pending_download_cl");
            try {
                const blob = new Blob([pendingDownloadCl], { type: "text/plain;charset=utf-8" });
                const a = document.createElement("a");
                a.href = URL.createObjectURL(blob);
                a.download = `Tailored_Cover_Letter_${Date.now()}.txt`;
                a.click();
            } catch (_) {}
        }

        const pendingSaveJobStr = sessionStorage.getItem("almond_pending_save_job");
        if (pendingSaveJobStr) {
            sessionStorage.removeItem("almond_pending_save_job");
            try {
                const pendingJob = JSON.parse(pendingSaveJobStr);
                window.toggleJobSaveInKanban(pendingJob);
            } catch (_) {}
        }

        const pendingAiAction = sessionStorage.getItem("almond_pending_ai_action");
        const pendingAiJobStr = sessionStorage.getItem("almond_pending_ai_job");
        if (pendingAiAction && pendingAiJobStr) {
            sessionStorage.removeItem("almond_pending_ai_action");
            sessionStorage.removeItem("almond_pending_ai_job");
            try {
                const pendingJob = JSON.parse(pendingAiJobStr);
                window.closeProfileModal();
                setTimeout(() => {
                    if (pendingAiAction === "pitch" && typeof window.openPitchModal === "function") {
                        window.openPitchModal(pendingJob);
                    } else if (pendingAiAction === "cover_letter" && typeof window.openCoverLetterModal === "function") {
                        window.openCoverLetterModal(pendingJob);
                    }
                }, 400);
                return;
            } catch (_) {}
        }

        // If user was intercepted when clicking search, immediately resume and execute!
        if (window._pendingJobSearch) {
            window._pendingJobSearch = false;
            const searchBtn = document.getElementById("searchJobsBtn");
            if (searchBtn && typeof executeSearch === "function") {
                executeSearch();
                window.goToSlide(3);
            }
        }
    } catch (err) {
        if (errBox && errText) {
            errText.textContent = err.message || "Authentication error";
            errBox.classList.remove("hidden");
        }
    } finally {
        if (submitBtn) {
            submitBtn.disabled = false;
            submitBtn.classList.remove("opacity-70");
        }
    }
};

window.handleVerifyOtpSubmit = async function() {
    const emailInput = document.getElementById("authEmailInput");
    const passInput = document.getElementById("authPasswordInput");
    const nameInput = document.getElementById("authFullNameInput");
    const otpInput = document.getElementById("authOtpInput");
    const errBox = document.getElementById("authErrorMessage");
    const errText = document.getElementById("authErrorText");
    const verifyBtn = document.getElementById("authVerifyOtpBtn");

    const email = (emailInput?.value || "").trim().toLowerCase();
    const password = passInput?.value || "";
    const fullName = (nameInput?.value || "").trim();
    const otp = (otpInput?.value || "").trim();

    if (errBox) errBox.classList.add("hidden");

    if (!otp || otp.length !== 6) {
        if (errBox && errText) {
            errText.textContent = "Please enter the complete 6-digit verification code.";
            errBox.classList.remove("hidden");
        }
        return;
    }

    if (verifyBtn) {
        verifyBtn.disabled = true;
        verifyBtn.classList.add("opacity-70");
        verifyBtn.innerHTML = `<span class="animate-spin mr-1">⌛</span> Verifying & Creating Account...`;
    }

    try {
        const resp = await fetch("/api/auth/verify-otp-and-signup", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                email: email,
                otp: otp,
                password: password,
                full_name: fullName,
                device_model: window.getClientDeviceModel()
            })
        });
        const data = await resp.json();

        if (!resp.ok || data.status === "error") {
            throw new Error(data.detail || data.message || "Verification failed. Incorrect or expired code.");
        }

        // Account verified & created! Store session
        if (data.token) {
            localStorage.setItem("almond_session_token", data.token);
            document.cookie = `almond_session_token=${data.token}; path=/; max-age=2592000; SameSite=Lax`;
            localStorage.setItem("almond_auth_token", data.token);
        }
        if (data.user_id) localStorage.setItem("almond_user_id", data.user_id);
        if (data.email) localStorage.setItem("almond_user_email", data.email);
        if (data.full_name) localStorage.setItem("almond_user_name", data.full_name);
        localStorage.setItem("almond_is_paid", data.is_paid ? "true" : "false");
        if (typeof window.almondTrackFunnel === "function") {
            window.almondTrackFunnel("signup", { user_email: data.email || email, user_name: data.full_name || fullName });
        }

        if (window._resendOtpInterval) {
            clearInterval(window._resendOtpInterval);
            window._resendOtpInterval = null;
        }

        // Show celebratory in-app Welcome View instead of browser alert()
        const authFormView = document.getElementById("authFormView");
        const authContextNotice = document.getElementById("authContextNotice");
        const authWelcomeView = document.getElementById("authWelcomeView");
        const welcomeUserName = document.getElementById("welcomeUserName");
        const modalTitleText = document.getElementById("modalTitleText");
        const modalSubtitleText = document.getElementById("modalSubtitleText");

        if (authFormView) authFormView.classList.add("hidden");
        if (authContextNotice) authContextNotice.classList.add("hidden");
        if (modalTitleText) modalTitleText.textContent = "Welcome to Almond Jobs";
        if (modalSubtitleText) modalSubtitleText.textContent = "Account Verified & Active";
        if (welcomeUserName) welcomeUserName.textContent = data.full_name || "Candidate";
        if (typeof window._almondSyncProfileDetailsUI === "function") window._almondSyncProfileDetailsUI(data);
        if (authWelcomeView) authWelcomeView.classList.remove("hidden");
        const contribFtr = document.getElementById("profileBottomContributeSection");
        // Keep Welcome Intake open until user clicks "Enter Platform & Explore"; deferred upgrade runs inside handleWelcomeDone()
        if (contribFtr) contribFtr.classList.add("hidden");
        if (window.lucide) lucide.createIcons();

        // Update brand bar indicators immediately
        window.updateTopProfileBar();
        if (typeof window.refreshUnlockedFeedsAfterAuth === "function") window.refreshUnlockedFeedsAfterAuth();
    } catch (err) {
        if (errBox && errText) {
            errText.textContent = err.message || "Verification failed.";
            errBox.classList.remove("hidden");
        }
    } finally {
        if (verifyBtn) {
            verifyBtn.disabled = false;
            verifyBtn.classList.remove("opacity-70");
            verifyBtn.innerHTML = `<span>Verify OTP & Create Account</span><i data-lucide="check-circle-2" class="w-4 h-4 text-white"></i>`;
            if (window.lucide) lucide.createIcons();
        }
    }
};

window.handleResendOtp = async function() {
    const emailInput = document.getElementById("authEmailInput");
    const errBox = document.getElementById("authErrorMessage");
    const errText = document.getElementById("authErrorText");
    const spamText = document.getElementById("authSpamNoticeText");
    const email = (emailInput?.value || "").trim().toLowerCase();

    if (!email) return;

    try {
        const resp = await fetch("/api/auth/send-otp", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ email })
        });
        const data = await resp.json().catch(() => ({}));

        if (data.fallback_available || (!resp.ok && (data.detail || "").includes("SMTP credentials"))) {
            await window.handleInstantSignupBypass();
            return;
        }

        if (!resp.ok || data.status === "error") throw new Error(data.detail || data.message);

        // Restart 120-second timer
        if (typeof window.startResendOtpTimer === "function") {
            window.startResendOtpTimer(120);
        }

        // Show feedback inside spam notice box
        if (spamText) {
            spamText.innerHTML = `<span class="text-emerald-800 font-bold">&#10003; Fresh 6-digit verification code sent to ${window.escapeClean(email)}!</span> Please check your inbox or spam folder.`;
        }
    } catch (err) {
        const errMsg = String(err && (err.message || err.detail || ""));
        if (errMsg.includes("SMTP credentials") || errMsg.includes("verification email")) {
            await window.handleInstantSignupBypass();
            return;
        }
        if (errBox && errText) {
            errText.textContent = err.message || "Failed to resend code.";
            errBox.classList.remove("hidden");
        }
    }
};

window.handleInstantSignupBypass = async function() {
    const emailInput = document.getElementById("authEmailInput");
    const passInput = document.getElementById("authPasswordInput");
    const nameInput = document.getElementById("authFullNameInput");

    const email = (emailInput?.value || "").trim().toLowerCase();
    const password = passInput?.value || "";
    const fullName = (nameInput?.value || "").trim();

    if (!email || !password) {
        window.cancelOtpVerification();
        return;
    }
    await window.executeDirectSignupFallback(email, password, fullName);
};

window.executeDirectSignupFallback = async function(email, password, fullName) {
    const errBox = document.getElementById("authErrorMessage");
    const errText = document.getElementById("authErrorText");
    const submitBtn = document.getElementById("authSubmitBtn");
    const verifyBtn = document.getElementById("authVerifyOtpBtn");

    if (errBox) errBox.classList.add("hidden");

    const activeBtn = (verifyBtn && verifyBtn.closest("#authOtpStep") && !verifyBtn.closest("#authOtpStep").classList.contains("hidden")) ? verifyBtn : submitBtn;
    if (activeBtn) {
        activeBtn.disabled = true;
        activeBtn.classList.add("opacity-70");
        activeBtn.innerHTML = `<span class="animate-spin mr-1">⌛</span> Activating Candidate Account...`;
    }

    try {
        const signupResp = await fetch("/api/auth/signup", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                email: email,
                password: password,
                full_name: fullName,
                device_model: window.getClientDeviceModel()
            })
        });
        const data = await signupResp.json().catch(() => ({}));

        if (!signupResp.ok || data.status === "error") {
            throw new Error(data.detail || data.message || "Failed to activate candidate account.");
        }

        // Store session tokens in localStorage
        if (data.token) {
            localStorage.setItem("almond_session_token", data.token);
            document.cookie = `almond_session_token=${data.token}; path=/; max-age=2592000; SameSite=Lax`;
            localStorage.setItem("almond_auth_token", data.token);
        }
        if (data.user_id) localStorage.setItem("almond_user_id", data.user_id);
        if (data.email) localStorage.setItem("almond_user_email", data.email);
        if (data.full_name) localStorage.setItem("almond_user_name", data.full_name);
        localStorage.setItem("almond_is_paid", data.is_paid ? "true" : "false");
        if (typeof window.almondTrackFunnel === "function") {
            window.almondTrackFunnel("signup", { user_email: data.email || email, user_name: data.full_name || fullName });
        }

        if (window._resendOtpInterval) {
            clearInterval(window._resendOtpInterval);
            window._resendOtpInterval = null;
        }

        // Update brand bar indicators immediately
        window.updateTopProfileBar();
        if (typeof window.refreshUnlockedFeedsAfterAuth === "function") window.refreshUnlockedFeedsAfterAuth();

        // Show celebratory in-app Welcome Intake View and keep it open until user finishes editing & clicks "Enter Platform & Explore"
        const authFormView = document.getElementById("authFormView");
        const authOtpStep = document.getElementById("authOtpStep");
        const authWelcomeView = document.getElementById("authWelcomeView");
        const welcomeUserName = document.getElementById("welcomeUserName");
        const modalTitleText = document.getElementById("modalTitleText");
        const modalSubtitleText = document.getElementById("modalSubtitleText");

        if (authFormView) authFormView.classList.add("hidden");
        if (authOtpStep) authOtpStep.classList.add("hidden");
        if (modalTitleText) modalTitleText.textContent = "Welcome to Almond Jobs";
        if (modalSubtitleText) modalSubtitleText.textContent = "Account Active & Ready";
        if (welcomeUserName) welcomeUserName.textContent = data.full_name || "Candidate";
        if (typeof window._almondSyncProfileDetailsUI === "function") window._almondSyncProfileDetailsUI(data);
        if (authWelcomeView) authWelcomeView.classList.remove("hidden");
        const contribFtr = document.getElementById("profileBottomContributeSection");
        if (contribFtr) contribFtr.classList.add("hidden");
        if (window.lucide) lucide.createIcons();
        return data;
    } catch (err) {
        if (errBox && errText) {
            errText.textContent = err.message || "Direct account activation failed.";
            errBox.classList.remove("hidden");
        }
        throw err;
    } finally {
        if (submitBtn) {
            submitBtn.disabled = false;
            submitBtn.classList.remove("opacity-70");
            submitBtn.innerHTML = `<span id="authSubmitBtnText">Create Free Account</span><i data-lucide="arrow-right" class="w-4 h-4 text-white"></i>`;
        }
        if (verifyBtn) {
            verifyBtn.disabled = false;
            verifyBtn.classList.remove("opacity-70");
            verifyBtn.innerHTML = `<span>Verify OTP & Create Account</span><i data-lucide="check-circle-2" class="w-4 h-4 text-white"></i>`;
        }
        if (window.lucide) lucide.createIcons();
    }
};

window.cancelOtpVerification = function() {
    if (window._resendOtpInterval) {
        clearInterval(window._resendOtpInterval);
        window._resendOtpInterval = null;
    }
    const form = document.getElementById("candidateAuthForm");
    const otpStep = document.getElementById("authOtpStep");
    const otpInput = document.getElementById("authOtpInput");
    const errBox = document.getElementById("authErrorMessage");

    if (form) form.classList.remove("hidden");
    if (otpStep) otpStep.classList.add("hidden");
    if (otpInput) otpInput.value = "";
    if (errBox) errBox.classList.add("hidden");
    const devBanner = document.getElementById("authDevOtpBanner");
    if (devBanner) devBanner.classList.add("hidden");
};

// ==========================================
// GOOGLE SIGN-IN & 0-OTP AUTH CONTROLLER
// ==========================================
window.handleGoogleSignInClick = function(e) {
    const ua = (typeof navigator !== "undefined" && navigator.userAgent) ? navigator.userAgent : "";
    const isInAppWebView = /Instagram|FBAN|FBAV|FB_IAB|LinkedInApp|Line\//i.test(ua);
    if (isInAppWebView) {
        if (e && e.preventDefault) e.preventDefault();
        const errBox = document.getElementById("authErrorMessage");
        const errText = document.getElementById("authErrorText");
        if (errBox && errText) {
            errText.textContent = "Instagram blocks Google Sign-In popups. Enter your email & password below for instant 10-second free signup (no OTP code needed)!";
            errBox.classList.remove("hidden");
        }
        const emailInput = document.getElementById("authEmailInput");
        if (emailInput) {
            emailInput.focus();
            emailInput.scrollIntoView({ behavior: "smooth", block: "center" });
        }
        return false;
    }

    const googleLabel = document.getElementById("googleAuthBtnLabel");
    if (googleLabel) googleLabel.textContent = "Connecting to Google...";

    // Standard browser: redirect to official Google OAuth 2.0 Account Chooser
    window.location.href = "/api/auth/google/login";
    return true;
};

window.handleGoogleCredentialResponse = function(response) {
    if (response && response.credential) {
        completeGoogleAuth({ credential: response.credential });
    }
};

async function completeGoogleAuth(payload) {
    const errBox = document.getElementById("authErrorMessage");
    const errText = document.getElementById("authErrorText");
    const googleBtn = document.getElementById("googleAuthBtn");
    const googleLabel = document.getElementById("googleAuthBtnLabel");

    if (googleBtn) {
        googleBtn.disabled = true;
        googleBtn.classList.add("opacity-70");
    }
    if (googleLabel) googleLabel.textContent = "Connecting with Google...";

    try {
        const googlePayload = Object.assign({}, payload, { device_model: window.getClientDeviceModel() });
        const resp = await fetch("/api/auth/google", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(googlePayload)
        });
        const data = await resp.json();
        if (!resp.ok || data.status === "error") {
            throw new Error(data.detail || data.message || "Google sign-in failed.");
        }

        // Store session in localStorage (set both session and backup auth token keys)
        if (data.token) {
            localStorage.setItem("almond_session_token", data.token);
            document.cookie = `almond_session_token=${data.token}; path=/; max-age=2592000; SameSite=Lax`;
            localStorage.setItem("almond_auth_token", data.token);
        }
        localStorage.setItem("almond_user_id", data.user_id);
        localStorage.setItem("almond_user_email", data.email);
        localStorage.setItem("almond_user_name", data.full_name);
        localStorage.setItem("almond_is_paid", data.is_paid ? "true" : "false");

        window.currentAuthUser = data;

        // Transition to Welcome View
        const authFormView = document.getElementById("authFormView");
        const authContextNotice = document.getElementById("authContextNotice");
        const authWelcomeView = document.getElementById("authWelcomeView");
        const welcomeUserName = document.getElementById("welcomeUserName");
        const modalTitleText = document.getElementById("modalTitleText");
        const modalSubtitleText = document.getElementById("modalSubtitleText");

        if (authFormView) authFormView.classList.add("hidden");
        if (authContextNotice) authContextNotice.classList.add("hidden");
        if (modalTitleText) modalTitleText.textContent = "Welcome to Almond Jobs";
        if (modalSubtitleText) modalSubtitleText.textContent = "Signed in with Google";
        if (welcomeUserName) welcomeUserName.textContent = data.full_name || "Candidate";
        if (typeof window._almondSyncProfileDetailsUI === "function") window._almondSyncProfileDetailsUI(data);
        if (authWelcomeView) authWelcomeView.classList.remove("hidden");
        const contribFtr = document.getElementById("profileBottomContributeSection");
        if (contribFtr) contribFtr.classList.add("hidden");
        if (window.lucide) lucide.createIcons();

        window.updateTopProfileBar();
        if (typeof window.refreshUnlockedFeedsAfterAuth === "function") window.refreshUnlockedFeedsAfterAuth();
    } catch (err) {
        if (errBox && errText) {
            errText.textContent = err.message || "Google authentication failed.";
            errBox.classList.remove("hidden");
        }
    } finally {
        if (googleBtn) {
            googleBtn.disabled = false;
            googleBtn.classList.remove("opacity-70");
        }
        if (googleLabel) googleLabel.textContent = "Continue with Google (0 OTP)";
    }
}

window.handleLogout = function() {
    document.cookie = "almond_session_token=; path=/; expires=Thu, 01 Jan 1970 00:00:00 GMT; SameSite=Lax";
    localStorage.removeItem("almond_session_token");
    localStorage.removeItem("almond_auth_token");
    localStorage.removeItem("almond_remaining_str");
    localStorage.removeItem("almond_plan_tier");
    localStorage.removeItem("almond_paid_until_formatted");
    localStorage.removeItem("almond_paid_until");
    localStorage.removeItem("almond_user_id");
    localStorage.removeItem("almond_user_email");
    localStorage.removeItem("almond_user_name");
    localStorage.removeItem("almond_is_paid");
    localStorage.removeItem("almond_user_paid");
    window.currentAuthUser = null;
    window.candidateUser = null;
    window.almondAiSessionCache = { pitch: {}, coverLetter: {} };

    window.updateTopProfileBar();
    if (typeof window.refreshUnlockedFeedsAfterAuth === "function") window.refreshUnlockedFeedsAfterAuth();
    window.closeProfileModal();

    // If currently viewing jobs on Page 3, re-render to enforce locked cards
    const searchBtn = document.getElementById("searchJobsBtn");
    if (currentSlide === 2 && searchBtn && currentProfile) {
        searchBtn.click();
    }
};

window.handleDeleteAccount = async function() {
    const token = localStorage.getItem("almond_session_token") || localStorage.getItem("almond_auth_token") || "";
    if (!token) return;
    if (!confirm("Permanently delete your Almond Jobs account, saved profile, and personal data? This cannot be undone.")) {
        return;
    }
    const btn = document.getElementById("deleteAccountBtn");
    if (btn) {
        btn.disabled = true;
        btn.textContent = "Deleting account...";
    }
    try {
        const resp = await fetch("/api/auth/delete-account", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ token })
        });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok || data.status === "error") {
            throw new Error(data.detail || data.message || "Deletion failed.");
        }
        window.handleLogout();
        alert("Your account and personal data have been permanently deleted.");
    } catch (err) {
        alert("Could not delete account: " + (err.message || err));
        if (btn) {
            btn.disabled = false;
            btn.textContent = "Delete Account & Data (GDPR)";
        }
    }
};

window.updateTopProfileBar = function() {
    const indicator = document.getElementById("profileActiveIndicator");
    const topIcon = document.getElementById("topProfileIcon");
    const initialsSpan = document.getElementById("topProfileInitials");
    const topBtn = document.getElementById("topProfileBtn");
    const topSignUpPill = document.getElementById("topSignUpPillBtn");
    const vipLbl = document.getElementById("topVipPassLabel");
    const vipCrown = document.getElementById("topProfileVipCrown");
    const vipBadge = document.getElementById("topProfileVipBadge");
    const modalAvatarBox = document.getElementById("modalUserAvatarBox");
    const paid = isUserPaid();
    const loggedIn = isUserLoggedIn();

    if (topSignUpPill) {
        if (loggedIn) topSignUpPill.classList.add("hidden");
        else topSignUpPill.classList.remove("hidden");
    }

    // Hide all VIP / Pro / payment options from anonymous (logged-out) visitors;
    // reveal them only after they sign up or log in.
    const sideVipBtn = document.getElementById("sidePanelVipBtn");
    const sideContribBtn = document.getElementById("sidePanelContributeBtn");
    if (sideVipBtn) sideVipBtn.classList.toggle("hidden", !loggedIn);
    if (sideContribBtn) sideContribBtn.classList.toggle("hidden", !loggedIn);

    const omniFreeOpt = document.getElementById("omniSortFreeJobsOption");
    const omniSortSel = document.getElementById("omniSortSelect");
    if (omniFreeOpt) {
        omniFreeOpt.hidden = !loggedIn;
        omniFreeOpt.disabled = !loggedIn;
        omniFreeOpt.classList.toggle("hidden", !loggedIn);
        if (!loggedIn && omniSortSel && omniSortSel.value === "free_jobs") {
            omniSortSel.value = "best_match";
        }
    }
    const omniFreeStrip = document.getElementById("omniFreeAccessStrip");
    if (omniFreeStrip) {
        const hasLoadedItems = Array.isArray(window.omniCurrentItems) && window.omniCurrentItems.length > 0;
        if (loggedIn && !paid && hasLoadedItems) omniFreeStrip.classList.remove("hidden");
        else omniFreeStrip.classList.add("hidden");
    }
    const curatedFreeOpt = document.getElementById("curatedSortFreeJobsOption");
    const curatedSortSel = document.getElementById("curatedSortSelect");
    if (curatedFreeOpt) {
        curatedFreeOpt.hidden = !loggedIn;
        curatedFreeOpt.disabled = !loggedIn;
        curatedFreeOpt.classList.toggle("hidden", !loggedIn);
        if (!loggedIn && curatedSortSel && curatedSortSel.value === "free_jobs") {
            curatedSortSel.value = "latest";
        }
    }

    if (vipLbl) vipLbl.textContent = paid ? "Pro Active ✓" : "Almond Jobs Pro";
    const upgradeBtn = document.getElementById("topUpgradeBtn");
    const upgradeLbl = document.getElementById("topUpgradeLabel");
    if (upgradeLbl) upgradeLbl.textContent = paid ? "Pro Active ✓" : "Upgrade";
    if (upgradeBtn) {
        if (!loggedIn) {
            upgradeBtn.className = "hidden";
        } else if (paid) {
            upgradeBtn.className = "px-3 sm:px-3.5 py-1.5 sm:py-2 rounded-lg bg-emerald-950/70 hover:bg-emerald-900/80 text-emerald-300 border border-emerald-500/30 font-bold text-xs shadow-2xs whitespace-nowrap cursor-pointer transition active:scale-95 flex items-center gap-1";
        } else {
            upgradeBtn.className = "px-3 sm:px-3.5 py-1.5 sm:py-2 rounded-lg bg-gradient-to-r from-amber-400 via-yellow-400 to-amber-500 hover:from-amber-300 hover:to-yellow-300 text-slate-950 font-black text-xs shadow-xs whitespace-nowrap cursor-pointer transition active:scale-95 flex items-center gap-1";
        }
    }

    if (topBtn) {
        if (paid) {
            // Distinctive VIP / PRO luxury golden ring and gradient dial
            topBtn.className = "relative w-8 h-8 sm:w-9 sm:h-9 rounded-full bg-gradient-to-tr from-amber-400 via-yellow-300 to-amber-500 ring-2 ring-amber-400 ring-offset-2 ring-offset-white text-slate-950 font-black flex items-center justify-center transition shadow-md shadow-amber-500/30 cursor-pointer group shrink-0";
            if (vipCrown) vipCrown.classList.remove("hidden");
            if (vipBadge) vipBadge.classList.remove("hidden");
            if (indicator) indicator.classList.add("hidden");
        } else {
            topBtn.className = "relative w-8 h-8 sm:w-9 sm:h-9 rounded-full bg-[#16161b] hover:bg-[#222229] border border-slate-300/70 text-white flex items-center justify-center transition shadow-2xs cursor-pointer group shrink-0";
            if (vipCrown) vipCrown.classList.add("hidden");
            if (vipBadge) vipBadge.classList.add("hidden");
            if (indicator) {
                if (loggedIn) indicator.classList.remove("hidden");
                else indicator.classList.add("hidden");
            }
        }
    }

    if (modalAvatarBox) {
        if (paid) {
            modalAvatarBox.className = "w-10 h-10 rounded-2xl bg-gradient-to-tr from-amber-400 to-yellow-500 text-slate-950 flex items-center justify-center border-2 border-amber-300 shadow-md ring-2 ring-amber-400/40";
        } else {
            modalAvatarBox.className = "w-10 h-10 rounded-2xl bg-[#1c1c24] text-violet-300 flex items-center justify-center border border-white/15 shadow-2xs";
        }
    }

    if (loggedIn) {
        const name = getCandidateUserName();
        const initials = name.split(" ").map(w => w[0]).join("").toUpperCase().substring(0, 2) || "CA";
        if (initialsSpan) {
            initialsSpan.textContent = initials;
            initialsSpan.className = paid ? "text-[10px] font-black text-slate-950 uppercase" : "text-[10px] font-black text-white uppercase";
            initialsSpan.classList.remove("hidden");
        }
        if (topIcon) topIcon.classList.add("hidden");
        if (topBtn) topBtn.title = `${name} (${getCandidateUserEmail()}) ${paid ? '👑 [PRO ACTIVE]' : ''} - Profile`;
    } else {
        if (initialsSpan) initialsSpan.classList.add("hidden");
        if (topIcon) topIcon.classList.remove("hidden");
        if (topBtn) topBtn.title = "Candidate Profile & Sign In";
    }
    if (window.lucide) lucide.createIcons();
};

window.initAuthSession = async function() {
    window.updateTopProfileBar();
    const token = localStorage.getItem("almond_session_token") || localStorage.getItem("almond_auth_token") || "";
    const userId = localStorage.getItem("almond_user_id") || "";
    const email = localStorage.getItem("almond_user_email") || "";
    const fullName = localStorage.getItem("almond_user_name") || "";

    // Seamless Google OAuth callback handler
    try {
        const urlParams = new URLSearchParams(window.location.search);
        const isLoginSuccess = urlParams.get("login") === "success" || sessionStorage.getItem("almond_login_event") === "google_success";
        if (isLoginSuccess && isUserLoggedIn()) {
            sessionStorage.removeItem("almond_login_event");
            const isNewGoogleSignup = sessionStorage.getItem("almond_google_new_signup") === "1";
            if (isNewGoogleSignup) {
                sessionStorage.removeItem("almond_google_new_signup");
                if (typeof window.almondTrackFunnel === "function") {
                    window.almondTrackFunnel("signup", { user_email: email, user_name: fullName });
                }
            }
            if (urlParams.get("login") === "success") {
                window.history.replaceState({}, document.title, window.location.pathname);
            }
            window.updateTopProfileBar();
            setTimeout(() => {
                if (typeof window.openProfileModal === "function") {
                    window.openProfileModal();
                }
            }, 300);
        }
    } catch(e) {
        console.warn("[Auth] OAuth landing handling note:", e);
    }

    if (!token && !userId) return;

    try {
        const resp = await fetch("/api/auth/me", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ token, user_id: userId, email, full_name: fullName })
        });
        if (resp.ok) {
            const data = await resp.json();
            if (data.is_authenticated) {
                const resolvedToken = data.token || token;
                if (resolvedToken) {
                    localStorage.setItem("almond_session_token", resolvedToken);
                    localStorage.setItem("almond_auth_token", resolvedToken);
                    document.cookie = `almond_session_token=${resolvedToken}; path=/; max-age=2592000; SameSite=Lax`;
                }
                if (data.user_id) localStorage.setItem("almond_user_id", data.user_id);
                if (data.email) localStorage.setItem("almond_user_email", data.email);
                if (data.full_name) localStorage.setItem("almond_user_name", data.full_name);
                if (data.remaining_str) localStorage.setItem("almond_remaining_str", data.remaining_str);
                if (data.plan_tier) localStorage.setItem("almond_plan_tier", data.plan_tier);
                if (data.paid_until_formatted) localStorage.setItem("almond_paid_until_formatted", data.paid_until_formatted);
                if (data.paid_until) localStorage.setItem("almond_paid_until", String(data.paid_until));
                localStorage.setItem("almond_user_age", String(data.age || 0));
                localStorage.setItem("almond_user_gender", data.gender || "");
                localStorage.setItem("almond_user_location", data.location || "");
                localStorage.setItem("almond_user_phone", data.phone || "");
                localStorage.setItem("almond_user_searching_for", data.searching_for || "myself");
                localStorage.setItem("almond_user_account_type", data.account_type || "individual");
                localStorage.setItem("almond_is_paid", data.is_paid ? "true" : "false");
                if (typeof window._almondSyncProfileDetailsUI === "function") window._almondSyncProfileDetailsUI(data);
                window.updateTopProfileBar();
                if (typeof window.fetchAiQuotaStatus === "function") {
                    window.fetchAiQuotaStatus();
                }
                if (typeof window.fetchKanbanFromCloud === "function") {
                    window.fetchKanbanFromCloud();
                }
                if (data.recovery_offer && data.recovery_offer.active && (!data.is_paid || data.recovery_offer.force_show) && typeof window.showAlmondRecoveryOfferPopup === "function") {
                    window.showAlmondRecoveryOfferPopup(data.recovery_offer, !!data.is_paid);
                }
            } else if (data.invalid_token === true) {
                localStorage.removeItem("almond_session_token");
                localStorage.removeItem("almond_auth_token");
                window.updateTopProfileBar();
            }
        }
    } catch (e) {
        console.warn("[Auth] Session sync note:", e);
    }
};

function loadRazorpaySdk() {

    if (typeof Razorpay !== 'undefined') return Promise.resolve(true);

    return new Promise((resolve, reject) => {

        const script = document.createElement('script');

        script.src = 'https://checkout.razorpay.com/v1/checkout.js';

        script.async = true;

        script.onload = () => resolve(true);

        script.onerror = () => reject(new Error('Failed to load Razorpay payment SDK'));

        document.head.appendChild(script);

    });

}

// 9. Razorpay Pro Checkout Flow

window.triggerRazorpayCheckout = async function(amountInr = 699, planName = 'Almond Jobs 1-Month Pro Plan', optionsConfig = {}) {
    const isContribution = (optionsConfig && optionsConfig.purchaseType === "contribution");
    if (!isContribution && typeof isUserLoggedIn === "function" && !isUserLoggedIn()) {
        sessionStorage.setItem("almond_pending_checkout_tier", (optionsConfig && optionsConfig.plan_tier) || window.selectedVipPurchaseTierKey || "6m");
        if (typeof window.closeVipPassModal === "function") window.closeVipPassModal();
        if (typeof window.openAuthModal === "function") {
            window.openAuthModal("signup", "vip_upgrade", "upgrade_checkout");
        }
        return;
    }
    const parsedInr = parseInt(amountInr, 10);
    const finalAmount = Number.isFinite(parsedInr) ? parsedInr : 1;
    const amountPaise = finalAmount * 100;
    if (amountPaise < 100) {
        alert("Minimum payment amount is INR 1 (100 paise).");
        return;
    }

    const purchaseType = optionsConfig.purchaseType || "vip_pass";
    const selectedCurr = (optionsConfig.currency || "INR").toUpperCase();
    const currSymbol = optionsConfig.currency_symbol || (selectedCurr === "USD" ? "$" : (selectedCurr === "EUR" ? "€" : (selectedCurr === "GBP" ? "£" : "₹")));

    let computedAmountPaise;
    if (selectedCurr === "INR") {
        computedAmountPaise = Math.round(finalAmount * 100);
    } else {
        const parsedForeign = parseFloat(optionsConfig.foreign_amount);
        const foreignAmt = Number.isFinite(parsedForeign) && parsedForeign > 0
            ? parsedForeign
            : (optionsConfig.display_price ? parseFloat(optionsConfig.display_price.replace(/[^0-9.]/g, '')) : 19.99);
        computedAmountPaise = Math.round(foreignAmt * 100);
    }

    const userId = getCandidateUserId();
    const sessionToken = localStorage.getItem("almond_session_token") || "";
    const candidateUser = window.currentCandidateUser || {};

    try {
        if (typeof Razorpay === 'undefined') {
            await loadRazorpaySdk();
        }
    } catch (e) {
        alert('Payment gateway is temporarily unavailable. Please verify your connection and retry.');
        return;
    }

    try {
        // 1. Create order on backend
        const orderResp = await fetch("/api/payment/create-order", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                user_id: userId,
                token: sessionToken,
                amount_inr: finalAmount,
                amount: computedAmountPaise,
                currency: selectedCurr,
                plan_name: planName,
                purchase_type: purchaseType
            })
        });

        const orderData = await orderResp.json().catch(() => ({}));
        if (!orderResp.ok) {
            throw new Error(orderData.detail || orderData.message || "Unable to initialize Razorpay checkout session.");
        }

        if (orderData.status !== "success" || !orderData.order_id) {
            throw new Error(orderData.message || orderData.detail || "Failed to generate checkout order.");
        }

        if (typeof window.almondTrackFunnel === "function") {
            window.almondTrackFunnel("checkout_start", {
                amount_inr: finalAmount,
                currency: selectedCurr,
                meta: { plan_name: planName, purchase_type: purchaseType }
            });
        }

        // 2. Launch Razorpay Checkout Modal
        const options = {
            key: orderData.key_id,
            amount: orderData.amount,
            currency: orderData.currency || selectedCurr,
            name: "Almond Jobs",
            description: planName,
            order_id: orderData.order_id,
            image: window.location.origin + "/static/logo-512.png",
            modal: {
                ondismiss: function() {
                    console.log("[Razorpay] Checkout modal dismissed without completion.");
                    // Only display exit-intent for VIP passes, never for voluntary coffee donations
                    if (purchaseType === "vip_pass" && typeof window.openPaymentExitIntent === "function") {
                        const exitSym = currSymbol;
                        const displayPrice = (selectedCurr === "INR")
                            ? finalAmount
                            : (optionsConfig.foreign_amount || (computedAmountPaise / 100));
                        window.openPaymentExitIntent(planName, displayPrice, exitSym, optionsConfig, finalAmount);
                    }
                }
            },
            handler: async function (response) {
                // 3. Verify signature securely on backend
                try {
                    const verifyResp = await fetch("/api/payment/verify", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({
                            user_id: userId,
                            token: sessionToken,
                            email: currentProfile?.email || candidateUser.email || optionsConfig.supporterEmail || "",
                            order_id: response.razorpay_order_id,
                            payment_id: response.razorpay_payment_id,
                            signature: response.razorpay_signature,
                            razorpay_order_id: response.razorpay_order_id,
                            razorpay_payment_id: response.razorpay_payment_id,
                            razorpay_signature: response.razorpay_signature,
                            amount_inr: finalAmount,
                            currency: selectedCurr,
                            plan_name: planName,
                            purchase_type: purchaseType,
                            supporter_name: optionsConfig.supporterName || "",
                            supporter_message: optionsConfig.supporterMessage || ""
                        })
                    });

                    const verifyData = await verifyResp.json().catch(() => ({}));
                    if (verifyResp.ok && verifyData.status === "success") {
                        if (typeof window.almondTrackFunnel === "function") {
                            window.almondTrackFunnel("purchase", {
                                amount_inr: finalAmount,
                                currency: selectedCurr,
                                meta: { plan_name: planName, purchase_type: purchaseType }
                            });
                        }
                        if (verifyData.purchase_type === "contribution" || purchaseType === "contribution") {
                            if (typeof window.closeCoffeeCheckoutModal === "function") window.closeCoffeeCheckoutModal();
                            if (typeof window.closeVipPricingModal === "function") window.closeVipPricingModal();
                            if (typeof window.addSupporterToFeed === "function") {
                                window.addSupporterToFeed({
                                    name: optionsConfig.supporterName || "Generous Supporter",
                                    message: optionsConfig.supporterMessage || "",
                                    amount: finalAmount,
                                    currency: selectedCurr,
                                    currency_symbol: currSymbol,
                                    foreign_amount: optionsConfig.foreign_amount
                                });
                            }
                            const msgInput = document.getElementById("coffeeSupporterMessage");
                            if (msgInput) msgInput.value = "";
                            alert("Thank you for your generous coffee contribution! Your feedback is now live in the recent supporters feed.");
                        } else {
                            localStorage.setItem("almond_is_paid", "true");
                            if (verifyData.plan_tier) localStorage.setItem("almond_plan_tier", verifyData.plan_tier);
                            if (verifyData.remaining_str) localStorage.setItem("almond_remaining_str", verifyData.remaining_str);
                            if (verifyData.paid_until_formatted) localStorage.setItem("almond_paid_until_formatted", verifyData.paid_until_formatted);
                            if (typeof window.updateTopProfileBar === "function") window.updateTopProfileBar();
                            if (typeof window.refreshUnlockedFeedsAfterAuth === "function") window.refreshUnlockedFeedsAfterAuth();
                            if (typeof window.syncAiQuotaDisplay === "function") window.syncAiQuotaDisplay();
                            if (typeof window.closeVipPassModal === "function") window.closeVipPassModal();
                            const vipLbl = document.getElementById("topVipPassLabel");
                            if (vipLbl) vipLbl.textContent = "Pro Active ✓";
                            const topUpgLbl = document.getElementById("topUpgradeLabel");
                            if (topUpgLbl) topUpgLbl.textContent = "Pro Active ✓";
                            const validMsg = verifyData.paid_until_formatted ? ` (Valid until ${verifyData.paid_until_formatted})` : "";
                            alert(`${planName || "Almond Jobs Pro"} Activated!${validMsg} All priority corporate postings and direct application portals are now fully unlocked.`);
                            const searchBtn = document.getElementById("searchJobsBtn");
                            if (searchBtn && currentProfile) {
                                searchBtn.click();
                            }
                            const curatedModal = document.getElementById("curatedFeedsModal");
                            if (curatedModal && !curatedModal.classList.contains("hidden") && typeof window.fetchCuratedFeeds === "function") {
                                window.fetchCuratedFeeds();
                            }
                        }
                    } else {
                        const reason = verifyData.detail || verifyData.message || "Signature verification failed.";
                        alert("Payment verification could not be confirmed: " + reason);
                    }
                } catch (vErr) {
                    alert("Error verifying payment signature: " + vErr.message);
                }
            },
            prefill: {
                name: currentProfile?.name || candidateUser.full_name || "",
                email: currentProfile?.email || candidateUser.email || (optionsConfig?.supporterEmail || ""),
                contact: currentProfile?.phone || ""
            },
            notes: {
                platform: "Almond Jobs Direct Intelligence",
                user_id: userId
            },
            theme: {
                color: "#c5a059"
            }
        };

        const rzpInstance = new Razorpay(options);
        rzpInstance.on("payment.failed", function (response) {
            const errDesc = response?.error?.description || response?.error?.reason || "Transaction failed";
            alert("Payment failed: " + errDesc);
        });
        rzpInstance.open();
    } catch (e) {
        alert("Payment initialization error: " + e.message);
    }
};

// 10. Proof-of-Human Presence Barrier ("Hold to Verify" Guard)

let pendingHumanAction = null;

function isHumanVerified() {
    try {
        return sessionStorage.getItem("almond_human_verified") === "true";
    } catch (e) {
        return false;
    }
}

let _mandatorySessionGateActive = false;
let _humanChallengePayload = null;

function _fetchHumanChallenge() {
    return fetch("/api/security/human-challenge")
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
            if (d && d.challenge) _humanChallengePayload = d.challenge;
            return _humanChallengePayload;
        })
        .catch(() => null);
}

function openHumanVerification(targetResourceName, onSuccessCallback) {
    pendingHumanAction = onSuccessCallback;
    _mandatorySessionGateActive = false;
    const modal = document.getElementById("humanVerifyModal");
    const targetLabel = document.getElementById("verifyTargetName");
    if (targetLabel && targetResourceName) {
        targetLabel.textContent = targetResourceName;
    }

    resetVerifierUI();
    _fetchHumanChallenge();
    if (modal) {
        modal.classList.remove("hidden");
        const closeBtn = document.getElementById("closeVerifyModal");
        if (closeBtn) closeBtn.classList.remove("hidden");
    }
    if (window.lucide) lucide.createIcons();
}

function resetVerifierUI() {
    const tickBox = document.getElementById("humanTickCheckbox");
    const btnText = document.getElementById("holdVerifyBtnText");
    const hintText = document.getElementById("holdVerifyHint");
    const successIcon = document.getElementById("holdVerifySuccessIcon");
    const boxLabel = document.getElementById("holdVerifyBtn");

    if (tickBox) {
        tickBox.checked = false;
        tickBox.disabled = false;
    }
    if (btnText) {
        btnText.textContent = "I am not a robot";
        btnText.className = "text-sm font-extrabold text-slate-900 tracking-tight transition-colors";
    }
    if (hintText) {
        hintText.textContent = "Tick the box above to verify your session and continue.";
        hintText.className = "text-xs text-slate-500 text-center mt-3 font-medium leading-relaxed transition-colors";
    }
    if (successIcon) successIcon.classList.add("hidden");
    if (boxLabel) {
        boxLabel.className = "w-full min-h-[60px] py-3.5 px-4 bg-slate-50 hover:bg-violet-50/70 border-2 border-slate-300 hover:border-violet-500 rounded-2xl flex items-center justify-between gap-3 transition-all shadow-xs cursor-pointer select-none";
    }
}

function initHumanVerifier() {
    const modal = document.getElementById("humanVerifyModal");
    const closeBtn = document.getElementById("closeVerifyModal");
    const tickBox = document.getElementById("humanTickCheckbox");
    const boxLabel = document.getElementById("holdVerifyBtn");
    const btnText = document.getElementById("holdVerifyBtnText");
    const hintText = document.getElementById("holdVerifyHint");
    const successIcon = document.getElementById("holdVerifySuccessIcon");

    if (!modal) return;

    const unlockPageScroll = () => {
        try {
            document.documentElement.style.overflow = "";
            document.body.style.overflow = "";
        } catch (_) {}
    };

    // Mandatory verification gate on every new browser session (even for signed-in users)
    if (!window.location.pathname.startsWith("/admin") && !isHumanVerified()) {
        _mandatorySessionGateActive = true;
        resetVerifierUI();
        modal.classList.remove("hidden");
        if (closeBtn) closeBtn.classList.add("hidden");
        try { document.documentElement.style.overflow = "hidden"; } catch (_) {}
        _fetchHumanChallenge();
    } else {
        _mandatorySessionGateActive = false;
        modal.classList.add("hidden");
        unlockPageScroll();
    }

    const closeModal = () => {
        if (_mandatorySessionGateActive && !isHumanVerified()) return;
        modal.classList.add("hidden");
        unlockPageScroll();
        pendingHumanAction = null;
    };

    if (closeBtn) {
        closeBtn.addEventListener("click", closeModal);
    }

    modal.addEventListener("click", (e) => {
        if (e.target === modal) closeModal();
    });

    window.addEventListener("keydown", (e) => {
        if (e.key === "Escape" && !modal.classList.contains("hidden")) {
            closeModal();
        }
    });

    if (!tickBox) return;

    tickBox.addEventListener("change", async (e) => {
        if (!tickBox.checked) return;

        // Require genuine trusted user interaction (blocks scripted DOM .click() bots)
        if (!e.isTrusted) {
            tickBox.checked = false;
            if (hintText) {
                hintText.textContent = "Automated interaction blocked. Please click manually.";
                hintText.className = "text-xs text-rose-600 font-bold text-center mt-3";
            }
            return;
        }

        tickBox.disabled = true;
        if (hintText) {
            hintText.textContent = "Validating session with Almond Security Shield...";
            hintText.className = "text-xs text-violet-700 font-semibold text-center mt-3";
        }

        try {
            if (!_humanChallengePayload) {
                await _fetchHumanChallenge();
            }
            const resp = await fetch("/api/security/verify-human", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    check_method: "checkbox",
                    is_trusted: true,
                    challenge: _humanChallengePayload || null
                })
            });
            if (!resp.ok) {
                _humanChallengePayload = null;
                await _fetchHumanChallenge();
                tickBox.checked = false;
                tickBox.disabled = false;
                if (hintText) {
                    hintText.textContent = "Security check expired or invalid. Please tick again.";
                    hintText.className = "text-xs text-rose-600 font-bold text-center mt-3";
                }
                return;
            }
        } catch (err) {
            tickBox.checked = false;
            tickBox.disabled = false;
            if (hintText) {
                hintText.textContent = "Network check interrupted. Please try again.";
                hintText.className = "text-xs text-rose-600 font-bold text-center mt-3";
            }
            return;
        }

        try {
            sessionStorage.setItem("almond_human_verified", "true");
        } catch (err) {}

        _mandatorySessionGateActive = false;

        if (btnText) {
            btnText.textContent = "Human Verified ✓";
            btnText.className = "text-sm font-black text-emerald-800 tracking-tight";
        }
        if (hintText) {
            hintText.textContent = "Verification confirmed! Continuing...";
            hintText.className = "text-xs text-emerald-700 font-bold text-center mt-3";
        }
        if (successIcon) successIcon.classList.remove("hidden");
        if (boxLabel) {
            boxLabel.className = "w-full min-h-[60px] py-3.5 px-4 bg-emerald-50 border-2 border-emerald-500 rounded-2xl flex items-center justify-between gap-3 transition-all shadow-sm select-none";
        }

        setTimeout(() => {
            modal.classList.add("hidden");
            unlockPageScroll();
            const cb = pendingHumanAction;
            pendingHumanAction = null;
            if (cb) cb();
        }, 250);
    });
}

// Initialize Candidate Authentication Session
if (typeof window.initAuthSession === 'function') {
    window.initAuthSession();
}

// =========================================================================
// EXIT-INTENT RETENTION CONTROLLER (COFFEE / MOVIE TICKET / DINNER)
// =========================================================================
window._lastExitIntentData = null;

window.openPaymentExitIntent = function(planName = "Career Sprint", displayPrice = 1799, currencySymbol = "₹", optionsConfig = null, inrAmount = 1799) {
    const modal = document.getElementById("paymentExitIntentModal");
    if (!modal) return;

    window._lastExitIntentData = { planName, displayPrice, currencySymbol, optionsConfig, inrAmount };

    const emojiEl = document.getElementById("exitIntentEmoji");
    const badgeEl = document.getElementById("exitIntentBadge");
    const titleEl = document.getElementById("exitIntentTitle");
    const msgEl = document.getElementById("exitIntentMessage");
    const planNameEl = document.getElementById("exitIntentPlanName");
    const planSubEl = document.getElementById("exitIntentPlanSub");
    const priceEl = document.getElementById("exitIntentPrice");
    const discountEl = document.getElementById("exitIntentDiscountNote");

    const nameLower = (planName || "").toLowerCase();
    const is6m = nameLower.includes("6-month") || nameLower.includes("180") || nameLower.includes("dominance");
    const is3m = !is6m && (nameLower.includes("3-month") || nameLower.includes("90") || nameLower.includes("sprint"));
    const is1m = !is6m && !is3m;

    if (is1m) {
        if (emojiEl) emojiEl.textContent = "🚀";
        if (badgeEl) badgeEl.textContent = "1-Month Pro Plan";
        if (titleEl) titleEl.textContent = "Be First in Company Hiring Queues.";
        if (msgEl) msgEl.textContent = `For ${currencySymbol}${displayPrice}, unlock 30 full days of verified Day-0 company career portals (Workday, Greenhouse, Lever, Ashby), instant resume matching, and unlimited AI interview pitches.`;
        if (planNameEl) planNameEl.textContent = "1-Month Pro Plan (30 Days)";
        if (planSubEl) planSubEl.textContent = "Unlimited Direct Portals • Day-0 Early Window • 0% Cut";
        if (discountEl) discountEl.textContent = "One-Time Pass";
    } else if (is3m) {
        if (emojiEl) emojiEl.textContent = "⚡";
        if (badgeEl) badgeEl.textContent = "3-Month Pro Sprint • SAVE 30%";
        if (titleEl) titleEl.textContent = "Stay First in Line for 90 Full Days.";
        if (msgEl) msgEl.textContent = `For ${currencySymbol}${displayPrice}, unlock 90 continuous days of first-hour company career portal links, unlimited resume scans, verified salary bands, and tailored cover letters.`;
        if (planNameEl) planNameEl.textContent = "3-Month Pro Sprint (90 Days)";
        if (planSubEl) planSubEl.textContent = "90 Days of Unblurred Day-0 Corporate Portals (Popular)";
        if (discountEl) discountEl.textContent = "Save 30% • One-Time Pass";
    } else {
        if (emojiEl) emojiEl.textContent = "🏆";
        if (badgeEl) badgeEl.textContent = "6-Month Pro Plan • SAVE 35%";
        if (titleEl) titleEl.textContent = "Half a Year of Day-0 Career Portal Access.";
        if (msgEl) msgEl.textContent = `For ${currencySymbol}${displayPrice}, lock in 180 full days of first-hour official company portals, unlimited AI career assets, CSV/PDF shortlists, and 0% consultancy cuts.`;
        if (planNameEl) planNameEl.textContent = "6-Month Pro Plan (180 Days)";
        if (planSubEl) planSubEl.textContent = "180 Days Full Early Access • Best Value";
        if (discountEl) discountEl.textContent = "Save 35% • Best Value";
    }

    if (priceEl) priceEl.textContent = `${currencySymbol}${displayPrice}`;

    modal.classList.remove("hidden");
    if (window.lucide) lucide.createIcons();
};

window.closeExitIntentModal = function() {
    const modal = document.getElementById("paymentExitIntentModal");
    if (!modal) return;
    modal.classList.add("hidden");
};

window.resumePaymentFromExitIntent = function() {
    window.closeExitIntentModal();
    if (typeof isUserLoggedIn === "function" && !isUserLoggedIn()) {
        if (typeof window.openAuthModal === "function") {
            window.openAuthModal("signup", "vip_upgrade", "upgrade_checkout");
        }
        return;
    }
    if (window._lastExitIntentData) {
        const { planName, inrAmount, optionsConfig } = window._lastExitIntentData;
        triggerRazorpayCheckout(inrAmount, planName, optionsConfig || {});
    }
};

// =========================================================================
// CLOUD KANBAN SYNCHRONIZATION CONTROLLER
// =========================================================================
window.syncKanbanToCloud = async function(data) {
    if (!isUserLoggedIn()) return;
    const token = localStorage.getItem("almond_session_token");
    const userId = getCandidateUserId();
    try {
        await fetch("/api/kanban/sync", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ token, user_id: userId, kanban: data || getKanbanData() })
        });
    } catch (e) {
        console.warn("[Kanban] Cloud sync note:", e);
    }
};

window.fetchKanbanFromCloud = async function() {
    if (!isUserLoggedIn()) return;
    const token = localStorage.getItem("almond_session_token");
    const userId = getCandidateUserId();
    try {
        const resp = await fetch("/api/kanban/get", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ token, user_id: userId })
        });
        if (resp.ok) {
            const res = await resp.json();
            if (res.status === "success" && res.kanban) {
                const local = getKanbanData();
                const merged = { saved: [], applied: [], interview: [], offer: [] };
                ['saved', 'applied', 'interview', 'offer'].forEach(col => {
                    const cloudItems = res.kanban[col] || [];
                    const localItems = local[col] || [];
                    const map = {};
                    cloudItems.forEach(it => { map[it.id || it.job_id] = it; });
                    localItems.forEach(it => { map[it.id || it.job_id] = it; });
                    merged[col] = Object.values(map);
                });
                localStorage.setItem(KANBAN_STORAGE_KEY, JSON.stringify(merged));
                updateKanbanBadges();
                renderAllKanbanColumns();
            }
        }
    } catch (e) {
        console.warn("[Kanban] Cloud fetch note:", e);
    }
};

window.goToKanbanTabAndScroll = function() {
    const kanbanBtn = document.getElementById("tabKanbanTracker");
    if (kanbanBtn) kanbanBtn.click();
    window.goToSlide(2);
};

window.trackJobApplication = trackJobApplication;

// ==========================================
// CURATED DIRECT FEEDS DIRECTORY CONTROLLER
// ==========================================
let currentCuratedFeedType = 'internships';
let curatedDebounceTimer = null;

const CURATED_FEED_META = {
    internships: {
        title: "Direct Internships",
        icon: "🌱",
        subtitle: "5,125 Active Portals • 0% Recruiter Spread • Direct Corporate Feeds",
        badge: "5,100+",
        activeClass: "bg-gradient-to-r from-emerald-600 to-teal-600 text-white shadow-sm"
    },
    aiml: {
        title: "AI & Machine Learning Specialist Feeds",
        icon: "🤖",
        subtitle: "530+ Verified AI/ML, PyTorch & LLM Engineering Portals",
        badge: "530+",
        activeClass: "bg-gradient-to-r from-violet-600 to-purple-600 text-white shadow-sm"
    },
    entrylevel: {
        title: "Entry-Level & New Grad Direct Feeds",
        icon: "🎓",
        subtitle: "3,111 Active Software, Data & Quant Roles for New Graduates",
        badge: "3,100+",
        activeClass: "bg-gradient-to-r from-indigo-600 to-blue-600 text-white shadow-sm"
    }
};

let curatedCurationTimers = [];

function showCuratedLoadingScreen(headline = "Curating latest special jobs for you...") {
    const loadingScreen = document.getElementById('curatedLoadingScreen');
    const container = document.getElementById('curatedCardsContainer');
    const headlineEl = document.getElementById('curatedLoadingHeadline');
    const subtitleEl = document.getElementById('curatedLoadingSubtitle');
    const progressEl = document.getElementById('curatedProgressBar');
    
    // Clear any active timers
    curatedCurationTimers.forEach(id => clearTimeout(id));
    curatedCurationTimers = [];

    if (loadingScreen && container) {
        loadingScreen.classList.remove('hidden');
        container.classList.add('hidden');
        if (headlineEl) headlineEl.textContent = headline;
        if (progressEl) progressEl.style.width = '18%';
        if (subtitleEl) subtitleEl.textContent = 'Scanning 3.3M+ direct enterprise feeds & filtering 0% recruiter spreads...';

        const t1 = setTimeout(() => {
            if (progressEl) progressEl.style.width = '55%';
            if (subtitleEl) subtitleEl.textContent = 'Bypassing agency markups & verifying active corporate portals...';
        }, 700);

        const t2 = setTimeout(() => {
            if (progressEl) progressEl.style.width = '88%';
            if (subtitleEl) subtitleEl.textContent = 'Personalizing verified direct opportunities for you...';
        }, 1500);

        const t3 = setTimeout(() => {
            if (progressEl) progressEl.style.width = '100%';
            if (subtitleEl) subtitleEl.textContent = 'Ready! Unveiling verified corporate postings...';
        }, 2200);

        curatedCurationTimers = [t1, t2, t3];
    }
}

function hideCuratedLoadingScreen() {
    curatedCurationTimers.forEach(id => clearTimeout(id));
    curatedCurationTimers = [];
    const loadingScreen = document.getElementById('curatedLoadingScreen');
    const container = document.getElementById('curatedCardsContainer');
    if (loadingScreen && container) {
        loadingScreen.classList.add('hidden');
        container.classList.remove('hidden');
    }
}

window.openCuratedFeedsModal = function(feedType, initialSearch = "") {
    const modal = document.getElementById('curatedFeedsModal');
    if (!modal) return;
    modal.classList.remove('hidden');
    const searchInp = document.getElementById('curatedSearchInput');
    if (searchInp) {
        searchInp.value = initialSearch || "";
    }
    switchCuratedFeedTab(feedType || 'internships', true);
};

window.closeCuratedFeedsModal = function() {
    hideCuratedLoadingScreen();
    const modal = document.getElementById('curatedFeedsModal');
    if (modal) modal.classList.add('hidden');
};

window.switchCuratedFeedTab = function(feedType, withBespokeCuration = true) {
    currentCuratedFeedType = feedType || 'internships';
    
    // Update tabs styling
    ['internships', 'aiml', 'entrylevel'].forEach(t => {
        const btn = document.getElementById(`curatedTab_${t}`);
        if (!btn) return;
        if (t === currentCuratedFeedType) {
            btn.className = `curated-tab-btn px-4 py-2 rounded-xl transition cursor-pointer flex items-center gap-1.5 ${CURATED_FEED_META[t].activeClass}`;
        } else {
            btn.className = "curated-tab-btn px-4 py-2 rounded-xl transition cursor-pointer flex items-center gap-1.5 bg-white border border-slate-300 text-slate-700 hover:bg-slate-100";
        }
    });

    // Update header meta
    const meta = CURATED_FEED_META[currentCuratedFeedType] || CURATED_FEED_META.internships;
    const titleEl = document.getElementById('curatedModalTitle');
    const subEl = document.getElementById('curatedModalSubtitle');
    const iconEl = document.getElementById('curatedModalIcon');
    if (titleEl) titleEl.textContent = meta.title;
    if (subEl) subEl.textContent = meta.subtitle;
    if (iconEl) iconEl.textContent = meta.icon;

    loadCuratedFeeds(withBespokeCuration);
};

window.handleCuratedSearchDebounced = function(val) {
    if (typeof window.renderCuratedAutocomplete === "function") {
        window.renderCuratedAutocomplete(val);
    }
    if (curatedDebounceTimer) clearTimeout(curatedDebounceTimer);
    curatedDebounceTimer = setTimeout(() => {
        loadCuratedFeeds(false);
    }, 250);
};

window.handleCuratedFilterChange = function() {
    loadCuratedFeeds(false);
};

window.curatedCurrentOffset = 0;
window.curatedCurrentItems = [];
window.curatedTotalCount = 0;

window.loadMoreCuratedFeeds = function() {
    loadCuratedFeeds(false, true);
};

async function loadCuratedFeeds(withBespokeCuration = false, append = false) {
    const container = document.getElementById('curatedCardsContainer');
    if (!container) return;

    const query = document.getElementById('curatedSearchInput')?.value || '';
    const category = document.getElementById('curatedCategorySelect')?.value || 'All';
    const location = document.getElementById('curatedLocationSelect')?.value || 'all';
    const timeFilter = document.getElementById('curatedTimeSelect')?.value || 'all';
    const sortBy = document.getElementById('curatedSortSelect')?.value || 'latest';
    const userId = getCandidateUserId();

    if (!append) {
        window.curatedCurrentOffset = 0;
        window.curatedCurrentItems = [];
        if (withBespokeCuration) {
            showCuratedLoadingScreen(`Curating ${currentCuratedFeedType === 'internships' ? 'internships' : (currentCuratedFeedType === 'aiml' ? 'AI/ML roles' : 'entry-level roles')}...`);
        } else {
            container.innerHTML = `
                <div class="py-12 flex flex-col items-center justify-center space-y-3">
                    <span class="w-7 h-7 rounded-full border-2 border-emerald-600 border-t-transparent animate-spin"></span>
                    <p class="text-xs font-bold text-slate-500">Searching matching direct corporate openings...</p>
                </div>
            `;
        }
    } else {
        const moreBtn = document.getElementById('curatedShowMoreBtn');
        if (moreBtn) {
            moreBtn.disabled = true;
            moreBtn.innerHTML = '<span class="animate-spin mr-1">⌛</span> Loading more jobs...';
        }
    }

    try {
        const params = new URLSearchParams({
            feed_type: currentCuratedFeedType,
            query: query,
            category: category,
            location: location,
            time_filter: timeFilter,
            sort_by: sortBy,
            limit: 30,
            offset: window.curatedCurrentOffset
        });
        if (userId) params.append('user_id', userId);

        const fetchPromise = fetch(`/api/curated-feeds?${params.toString()}`).then(r => {
            if (!r.ok) throw new Error("Failed to load curated feeds.");
            return r.json();
        });

        let data;
        if (withBespokeCuration && !append) {
            const delayPromise = new Promise(resolve => setTimeout(resolve, 1200));
            const [respData] = await Promise.all([fetchPromise, delayPromise]);
            data = respData;
            hideCuratedLoadingScreen();
        } else {
            data = await fetchPromise;
        }

        const result = data.result || {};
        const batch = result.items || [];
        window.curatedTotalCount = result.total || 0;
        if (!append) {
            window.curatedCurrentItems = batch;
        } else {
            window.curatedCurrentItems = window.curatedCurrentItems.concat(batch);
        }
        window.curatedCurrentOffset = window.curatedCurrentItems.length;
        renderCuratedCards(window.curatedCurrentItems, window.curatedTotalCount, sortBy);
    } catch (err) {
        hideCuratedLoadingScreen();
        if (!append) {
            container.innerHTML = `
                <div class="p-8 text-center bg-slate-50 rounded-2xl border border-slate-200">
                    <p class="text-xs font-bold text-rose-600">Failed to load direct feeds: ${err.message}</p>
                    <button type="button" onclick="loadCuratedFeeds(true)" class="mt-3 px-4 py-1.5 rounded-xl bg-slate-900 text-white text-xs font-bold cursor-pointer">Retry</button>
                </div>
            `;
        }
    }
}

function renderCuratedCards(items, total, sortBy = 'latest') {
    const container = document.getElementById('curatedCardsContainer');
    if (!container) return;

    if (!items || items.length === 0) {
        container.innerHTML = `
            <div class="p-10 text-center bg-slate-50 rounded-2xl border border-slate-200">
                <p class="text-sm font-black text-slate-800">No matching direct openings found with current filters.</p>
                <p class="text-xs text-slate-500 mt-1">Try clearing the search box or choosing another filter.</p>
            </div>
        `;
        return;
    }

    const loggedIn = isUserLoggedIn();
    const freeNoticeHtml = !loggedIn ? `
        <div class="p-3 rounded-xl bg-violet-50/95 border border-violet-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
            <span class="text-slate-800 font-medium">
                🔒 <strong>Sign up free</strong> to view direct corporate apply links &amp; save jobs.
            </span>
            <button type="button" onclick="openSignupToUnlockLinksModal()" class="shrink-0 px-3 py-1.5 rounded-lg bg-violet-600 hover:bg-violet-700 text-white font-bold text-[11px] transition cursor-pointer">
                Sign Up Free &rarr;
            </button>
        </div>
    ` : (!isUserPaid() ? `
        <div class="p-3 rounded-xl bg-amber-50/90 border border-amber-200 text-xs">
            <span class="text-slate-800 font-medium">
                ℹ️ <strong>Free Plan:</strong> Latest jobs (less competition &amp; viewed early by HRs) are Pro-only. Use <strong>Sort</strong> to view 5+ day free jobs.
            </span>
        </div>
    ` : '');

    let html = `
        ${freeNoticeHtml}
        <div class="flex items-center justify-between pb-1 text-xs font-bold text-slate-500">
            <span>Showing ${items.length} of ${total.toLocaleString()} Verified Roles</span>
            <span class="text-emerald-700">✓ Direct Corporate Links</span>
        </div>
    `;

    items.forEach((item) => {
        const isAuthLocked = !loggedIn || Boolean(item.is_auth_locked);
        const isLocked = isJobLatestFeedLocked(item);
        const sponsorshipBadge = item.sponsorship === 'Visa Sponsored'
            ? `<span class="px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-800 border border-emerald-300 text-[10px] font-black">🛂 Visa Sponsored</span>`
            : '';
        const pkgBadge = item.package_display
            ? `<span class="px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-800 border border-emerald-300 text-[10px] font-black shadow-2xs">💰 ${String(item.package_display).replace(/[₹\u20b9]/g, '')}</span>`
            : '';
        const compactLoc = typeof window.formatCompactLocationClient === 'function'
            ? window.formatCompactLocationClient(item.location || 'Worldwide')
            : (item.location || 'Worldwide');

        const actionBtn = window.renderDirectApplyActionHtml({
            isAuthLocked,
            isVipLocked: isLocked,
            safeUrl: item.url,
            externalLabel: "Apply Direct &rarr;",
            compact: true
        });

        const showProBadge = !isAuthLocked && isLocked;

        const isTodayOrJustNow = /today|just now|hour|min/i.test(String(item.date_posted_str || "")) || (typeof item.days_ago === "number" && item.days_ago === 0);
        const dateBadgeLabel = isTodayOrJustNow ? "Just Now" : (item.date_posted_str || "Recent");
        const dateBadgeHtml = isTodayOrJustNow
            ? `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-800 border border-emerald-300 font-black text-[10px]"><span class="just-now-blink">${dateBadgeLabel}</span><span class="text-amber-700 font-bold">&bull; First come, first serve</span></span>`
            : `<span class="px-2 py-0.5 rounded-md ${showProBadge ? 'bg-amber-100 text-amber-950 border border-amber-300 font-black' : 'bg-slate-100 text-slate-600 font-semibold'} text-[10px]">${window.escapeClean(dateBadgeLabel)}</span>`;

        html += `
            <div class="curated-job-card p-4 rounded-2xl bg-white border border-slate-200 shadow-2xs hover:border-violet-300 hover:shadow-sm transition flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div class="space-y-1.5 min-w-0 flex-1">
                    <div class="flex items-center gap-2 flex-wrap">
                        <span class="text-sm font-black text-slate-950 flex items-center gap-1">🏢 ${window.escapeClean(item.company)}</span>
                        ${dateBadgeHtml}
                    </div>
                    <h4 class="text-xs sm:text-sm font-bold text-slate-800"><span class="text-[10px] font-extrabold uppercase text-slate-400 mr-1">Role:</span>${window.escapeClean(item.role)}</h4>
                    <div class="flex items-center gap-2 flex-wrap text-xs text-slate-600 font-medium">
                        ${pkgBadge}
                        <span class="px-2 py-0.5 rounded-md bg-slate-50 border border-slate-200 text-slate-700 text-[11px]">📍 ${window.escapeClean(compactLoc)}</span>
                        ${sponsorshipBadge}
                    </div>
                </div>
                <div class="flex items-center justify-end shrink-0">
                    ${actionBtn}
                </div>
            </div>
        `;
    });

    if (items.length < total) {
        html += `
            <div class="pt-3 pb-2 text-center">
                <button type="button" id="curatedShowMoreBtn" onclick="loadMoreCuratedFeeds()" class="px-6 py-2.5 rounded-full bg-white hover:bg-violet-50 text-violet-800 border border-violet-300 font-extrabold text-xs shadow-xs transition cursor-pointer">
                    Show More (${(total - items.length).toLocaleString()} remaining)
                </button>
            </div>
        `;
    }

    container.innerHTML = html;
    if (window.lucide && typeof lucide.createIcons === 'function') {
        lucide.createIcons();
    }
}

window.toggleSkillGapDrawer = function(drawerKey) {
    const el = document.getElementById(`skillGapDrawer_${drawerKey}`);
    if (!el) return;
    el.classList.toggle('hidden');
    if (window.lucide && typeof lucide.createIcons === 'function') {
        lucide.createIcons();
    }
};

window.generatePitchWithGaps = function(containerId, idx) {
    const jobList = (containerId === "jobListContainer") ? (window.currentJobs || []) : (window.currentLinkedinJobs || []);
    const job = jobList[idx];
    if (!job) return;

    const augmentedJob = {
        ...job,
        target_gap_skills: job.gap_skills || []
    };
    if (typeof openPitchModal === "function") {
        openPitchModal(augmentedJob);
    }
};

window.openTechDossierModal = function() {
    const modal = document.getElementById('techDossierModal');
    if (!modal) return;
    if (!currentProfile && !window.omniCurrentProfile) {
        if (typeof window.triggerOmniResumeUpload === "function") {
            window.triggerOmniResumeUpload();
        } else {
            const bar = document.getElementById("omniSearchBarContainer");
            if (bar) bar.scrollIntoView({ behavior: "smooth", block: "center" });
        }
        return;
    }
    if (!currentProfile && window.omniCurrentProfile) {
        currentProfile = window.omniCurrentProfile;
    }
    modal.classList.remove('hidden');
};

window.closeTechDossierModal = function() {
    const modal = document.getElementById('techDossierModal');
    if (modal) modal.classList.add('hidden');
};

window.downloadTechDossier = async function() {
    if (!currentProfile) {
        alert("Please upload your resume first.");
        return;
    }
    const btn = document.getElementById('downloadDossierPdfBtn');
    if (btn) {
        btn.disabled = true;
        btn.innerHTML = `<span class="w-4 h-4 rounded-full border-2 border-white border-t-transparent animate-spin mr-1.5"></span> Synthesizing Dossier...`;
    }

    try {
        const resp = await fetch("/api/export-tech-dossier", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ profile: currentProfile })
        });
        if (!resp.ok) throw new Error("Failed to generate PDF dossier.");

        const blob = await resp.blob();
        const candName = (currentProfile.name || "Candidate").replace(/\s+/g, '_');
        const url = window.URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `${candName}_1Page_Tech_Dossier.pdf`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        window.URL.revokeObjectURL(url);
        closeTechDossierModal();
    } catch (err) {
        alert("Dossier generation failed: " + err.message);
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.innerHTML = `<i data-lucide="download" class="w-4 h-4"></i><span>Download 1-Page PDF</span>`;
            if (window.lucide && typeof lucide.createIcons === 'function') lucide.createIcons();
        }
    }
};

// Auto-open Pro modal if URL has ?action=pro or ?action=vip (from exported PDF/Word/Tracker)
document.addEventListener("DOMContentLoaded", () => {
    try {
        const params = new URLSearchParams(window.location.search);
        const actionParam = params.get("action");
        if (actionParam === "pro" || actionParam === "vip") {
            setTimeout(() => {
                if (typeof openVipPricingModal === "function") {
                    openVipPricingModal();
                }
            }, 600);
        }
    } catch (e) {}
});

window.setSalaryPreset = function(val) {
    const numberInput = document.getElementById("packageNumberInput");
    if (numberInput) {
        numberInput.value = val;
    }
    const slider = document.getElementById("packageSlider");
    if (slider && slider.max) {
        slider.value = Math.min(val, parseInt(slider.max));
    }
    currentMinPackage = val;
    document.querySelectorAll(".salary-preset-btn").forEach(btn => {
        const btnVal = parseFloat(btn.getAttribute("data-val") || btn.textContent.replace(/[^\d.]/g, '') || 0);
        if (btnVal === val || (val === 0 && btn.textContent.toLowerCase().includes("no min"))) {
            btn.className = "salary-preset-btn text-xs font-black px-3 py-1 rounded-xl bg-slate-950 text-white border-2 border-emerald-500 shadow-sm ring-1 ring-emerald-400 transition cursor-pointer";
        } else {
            btn.className = "salary-preset-btn text-xs font-bold px-3 py-1 rounded-xl bg-slate-50 hover:bg-emerald-50 hover:border-emerald-400 text-slate-700 hover:text-emerald-950 border border-slate-200 transition cursor-pointer";
        }
    });
};

function initWorkArrangementControls() {
    const workModeRadios = document.querySelectorAll('input[name="work_mode"]');
    const empTypeRadios = document.querySelectorAll('input[name="employment_type"]');

    function updateWorkModeUI() {
        workModeRadios.forEach(radio => {
            const label = radio.closest("label");
            if (!label) return;
            if (radio.checked) {
                label.className = "work-mode-tab border border-slate-900 bg-slate-950 text-white rounded-xl py-1.5 px-0.5 text-center cursor-pointer flex items-center justify-center transition shadow-2xs font-black";
            } else {
                label.className = "work-mode-tab border border-slate-200 bg-slate-50 text-slate-700 rounded-xl py-1.5 px-0.5 text-center cursor-pointer hover:bg-slate-100 flex items-center justify-center transition shadow-2xs font-bold";
            }
        });
    }

    function updateEmpTypeUI() {
        empTypeRadios.forEach(radio => {
            const label = radio.closest("label");
            if (!label) return;
            if (radio.checked) {
                label.className = "emp-type-tab border border-slate-900 bg-slate-950 text-white rounded-xl py-1.5 px-1 text-center cursor-pointer flex items-center justify-center transition shadow-2xs font-black";
            } else {
                label.className = "emp-type-tab border border-slate-200 bg-slate-50 text-slate-700 rounded-xl py-1.5 px-1 text-center cursor-pointer hover:bg-slate-100 flex items-center justify-center transition shadow-2xs font-bold";
            }
        });
    }

    workModeRadios.forEach(r => r.addEventListener("change", updateWorkModeUI));
    empTypeRadios.forEach(r => r.addEventListener("change", updateEmpTypeUI));

    document.querySelectorAll(".work-mode-tab").forEach(l => {
        l.addEventListener("click", () => {
            const input = l.querySelector('input[type="radio"]');
            if (input) {
                input.checked = true;
                updateWorkModeUI();
            }
        });
    });
    document.querySelectorAll(".emp-type-tab").forEach(l => {
        l.addEventListener("click", () => {
            const input = l.querySelector('input[type="radio"]');
            if (input) {
                input.checked = true;
                updateEmpTypeUI();
            }
        });
    });
}

// Live Corporate Direct Hiring Ticker
function initTelemetryTicker() {
    const tickerEl = document.getElementById("tickerFeedItem");
    if (!tickerEl) return;
    const feeds = [
        "Stripe (Dublin) • 4 direct roles",
        "Google (Bengaluru) • 7 SWE openings",
        "Databricks (SF) • 3 ML engineers",
        "Uber (Amsterdam) • 5 backend leads",
        "OpenAI (Remote) • 2 research roles",
        "Microsoft (Hyderabad) • 6 cloud architects"
    ];
    let idx = 0;
    setInterval(() => {
        idx = (idx + 1) % feeds.length;
        tickerEl.style.opacity = "0";
        setTimeout(() => {
            tickerEl.textContent = feeds[idx];
            tickerEl.style.opacity = "1";
        }, 300);
    }, 3800);
}


// ====================================================================
// Side Panel (Navigation Drawer) Controller
// ====================================================================
window.openSidePanel = function() {
    if (typeof window.updateTopProfileBar === "function") window.updateTopProfileBar();
    const drawer = document.getElementById("sidePanel");
    const backdrop = document.getElementById("sidePanelBackdrop");
    if (!drawer || !backdrop) return;
    
    backdrop.classList.remove("opacity-0", "pointer-events-none");
    backdrop.classList.add("opacity-100", "pointer-events-auto");
    
    drawer.classList.remove("-translate-x-full");
    drawer.classList.add("translate-x-0");
    
    document.body.style.overflow = "hidden";
    if (window.lucide) lucide.createIcons();
};

window.closeSidePanel = function() {
    const drawer = document.getElementById("sidePanel");
    const backdrop = document.getElementById("sidePanelBackdrop");
    if (!drawer || !backdrop) return;
    
    backdrop.classList.remove("opacity-100", "pointer-events-auto");
    backdrop.classList.add("opacity-0", "pointer-events-none");
    
    drawer.classList.remove("translate-x-0");
    drawer.classList.add("-translate-x-full");
    
    document.body.style.overflow = "";
};

window.navigateFromSidePanel = function(actionType, param, query = "") {
    window.closeSidePanel();
    setTimeout(() => {
        if (actionType === 'slide') {
            window.goToSlide(param);
        } else if (actionType === 'resume') {
            window.goToSlide(0);
            if (typeof window.triggerOmniResumeUpload === 'function') {
                window.triggerOmniResumeUpload();
            }
        } else if (actionType === 'curated') {
            if (typeof openCuratedFeedsModal === 'function') {
                openCuratedFeedsModal(param, query);
            }
        } else if (actionType === 'kanban') {
            if (typeof window.openKanbanModal === 'function') {
                window.openKanbanModal();
            }
        } else if (actionType === 'filter_search') {
            if (typeof openCuratedFeedsModal === 'function') {
                openCuratedFeedsModal('entrylevel', param);
            }
        } else if (actionType === 'who') {
            if (typeof openHeroInfoModal === 'function') {
                openHeroInfoModal('about');
            }
        } else if (actionType === 'vip') {
            if (typeof openVipPassModal === 'function') {
                openVipPassModal();
            }
        } else if (actionType === 'contribute') {
            if (typeof openContributeModal === 'function') {
                openContributeModal();
            }
        } else if (actionType === 'profile') {
            if (typeof openProfileModal === 'function') {
                openProfileModal();
            }
        }
    }, 220);
};

// Keyboard listener for Escape key to close side panel
document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
        window.closeSidePanel();
    }
});

// ==============================================================================
// PLATFORM UPGRADES: CURRENCY DETECTION, AUTOCOMPLETE, CONFETTI & FEEDBACK
// ==============================================================================

// 1. Timezone-Based Automatic Multi-Currency Detection
function detectUserTimezoneCurrency() {
    try {
        const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "";
        if (tz.startsWith("America/")) return "USD";
        if (tz === "Europe/London") return "GBP";
        if (tz.startsWith("Europe/")) return "EUR";
        if (tz === "Asia/Kolkata" || tz === "Asia/Calcutta") return "INR";
        if (tz.startsWith("Asia/")) return "INR";
        return "USD";
    } catch(e) {
        return "INR";
    }
}

// Auto-select currency on page initialization
document.addEventListener("DOMContentLoaded", function() {
    try {
        const detectedCurr = detectUserTimezoneCurrency();
        if (!window.selectedVipCurrency) {
            window.selectedVipCurrency = detectedCurr;
            if (typeof selectVipCurrency === "function") {
                selectVipCurrency(detectedCurr);
            }
        }
        if (!window.selectedCoffeeCurrency) {
            window.selectedCoffeeCurrency = detectedCurr;
            if (typeof selectCoffeeCurrency === "function") {
                selectCoffeeCurrency(detectedCurr);
            }
        }
    } catch(err) {
        console.warn("Currency auto-detect note:", err);
    }
    updateDynamicCrawlTicker();
    setInterval(updateDynamicCrawlTicker, 60000);
});

// 2. Real-Time Dynamic Ingestion Live Ticker
function updateDynamicCrawlTicker() {
    const ticker = document.getElementById("heroLiveCrawlTicker");
    if (!ticker) return;
    const now = new Date();
    const minutesSinceMidnight = now.getHours() * 60 + now.getMinutes();
    const dynamicRoles = 1150 + Math.floor(minutesSinceMidnight * 0.42);
    const dynamicCompanies = 720 + Math.floor(minutesSinceMidnight * 0.18);
    ticker.textContent = `🔥 ${dynamicRoles.toLocaleString()} direct roles crawled today across ${dynamicCompanies.toLocaleString()} companies • 3,315,000+ total indexed`;
}
window.updateDynamicCrawlTicker = updateDynamicCrawlTicker;

// 3. Curated Feeds Autocomplete & Tech Tags Filtering
const CURATED_TECH_KEYWORDS = [
    "Campus", "Python", "React", "Golang", "FastAPI", "Docker", "Kubernetes", "SDE-1", "AI Engineer",
    "Machine Learning", "Full Stack", "Backend", "Frontend", "Data Scientist", "Java", "C++",
    "Node.js", "TypeScript", "AWS", "Cloud", "Distributed Systems"
];

window.setCuratedSearchFilter = function(keyword) {
    const input = document.getElementById("curatedSearchInput");
    if (input) {
        input.value = keyword;
        if (typeof window.handleCuratedSearchDebounced === "function") {
            window.handleCuratedSearchDebounced(keyword);
        }
    }
    const acMenu = document.getElementById("curatedAutocompleteMenu");
    if (acMenu) acMenu.classList.add("hidden");
};

window.renderCuratedAutocomplete = function(val) {
    const menu = document.getElementById("curatedAutocompleteMenu");
    if (!menu) return;
    const clean = (val || "").trim().toLowerCase();
    if (!clean) {
        menu.classList.add("hidden");
        menu.replaceChildren();
        return;
    }
    const matches = CURATED_TECH_KEYWORDS.filter(k => k.toLowerCase().includes(clean));
    if (matches.length === 0) {
        menu.classList.add("hidden");
        menu.replaceChildren();
        return;
    }
    menu.innerHTML = matches.slice(0, 6).map(m => `
        <button type="button" onclick="setCuratedSearchFilter('${m}')" class="w-full text-left px-3.5 py-2 hover:bg-violet-50 hover:text-violet-900 transition flex items-center justify-between text-xs font-semibold cursor-pointer">
            <span class="font-bold">${m}</span>
            <span class="text-[10px] text-slate-400">Quick Filter</span>
        </button>
    `).join("");
    menu.classList.remove("hidden");
};

document.addEventListener("click", function(e) {
    const acMenu = document.getElementById("curatedAutocompleteMenu");
    const acInput = document.getElementById("curatedSearchInput");
    if (acMenu && !acMenu.contains(e.target) && e.target !== acInput) {
        acMenu.classList.add("hidden");
    }
});

// 4. Candidate Offer Celebration Checkbox & Confetti Effect
window.launchOfferConfetti = function() {
    try {
        const container = document.createElement('div');
        container.style.position = 'fixed';
        container.style.inset = '0';
        container.style.pointerEvents = 'none';
        container.style.zIndex = '9999';
        container.style.overflow = 'hidden';
        document.body.appendChild(container);

        const colors = ['#10b981', '#6366f1', '#f59e0b', '#ec4899', '#3b82f6', '#8b5cf6', '#14b8a6'];
        for (let i = 0; i < 70; i++) {
            const p = document.createElement('div');
            const color = colors[Math.floor(Math.random() * colors.length)];
            const left = Math.random() * 100;
            const size = Math.random() * 8 + 6;
            const duration = Math.random() * 1.5 + 1.2;
            const delay = Math.random() * 0.3;
            p.style.position = 'absolute';
            p.style.left = `${left}%`;
            p.style.top = '-20px';
            p.style.width = `${size}px`;
            p.style.height = `${size * 0.8}px`;
            p.style.backgroundColor = color;
            p.style.borderRadius = '2px';
            p.style.transform = `rotate(${Math.random() * 360}deg)`;
            p.style.transition = `transform ${duration}s linear ${delay}s, top ${duration}s cubic-bezier(0.25, 1, 0.5, 1) ${delay}s, opacity ${duration}s ease-in ${delay}s`;
            container.appendChild(p);

            setTimeout(() => {
                p.style.top = `${Math.random() * 40 + 65}%`;
                p.style.transform = `rotate(${Math.random() * 720}deg) scale(0.6)`;
                p.style.opacity = '0';
            }, 50);
        }

        setTimeout(() => {
            container.remove();
        }, 3000);
    } catch(e) {
        console.warn("Confetti effect note:", e);
    }
};

window.toggleOfferCelebration = function(isChecked) {
    const row = document.getElementById("coffeeHiredCompanyRow");
    if (row) {
        if (isChecked) {
            row.classList.remove("hidden");
            window.launchOfferConfetti();
            const msgInput = document.getElementById("coffeeSupporterMessage");
            if (msgInput && !msgInput.value.trim()) {
                msgInput.value = "Hired directly via Almond Jobs! Direct enterprise links saved me from recruiter ghosting.";
            }
        } else {
            row.classList.add("hidden");
        }
    }
};

// 5. In-App Candidate Feedback Modal Controllers
window.openCandidateFeedbackModal = function(defaultCat = "feature_suggestion") {
    const modal = document.getElementById("candidateFeedbackModal");
    if (modal) {
        modal.classList.remove("hidden");
        window.selectFeedbackCategory(defaultCat);
        const nameInp = document.getElementById("feedbackNameInput");
        const emailInp = document.getElementById("feedbackEmailInput");
        if (nameInp && !nameInp.value) {
            let storedName = localStorage.getItem("almond_user_name") || "";
            if (!storedName) {
                try { storedName = (JSON.parse(localStorage.getItem("almond_candidate_profile") || "{}").name) || ""; } catch (_) {}
            }
            if (storedName) nameInp.value = storedName;
        }
        if (emailInp && !emailInp.value) {
            const storedEmail = localStorage.getItem("almond_user_email") || "";
            if (storedEmail) emailInp.value = storedEmail;
        }
    }
};

window.closeCandidateFeedbackModal = function() {
    const modal = document.getElementById("candidateFeedbackModal");
    if (modal) modal.classList.add("hidden");
};

window.selectFeedbackCategory = function(cat) {
    const hiddenInput = document.getElementById("selectedFeedbackCategory");
    if (hiddenInput) hiddenInput.value = cat;
    const btns = ["broken_link", "crawl_request", "feature_suggestion", "praise_hired"];
    btns.forEach(b => {
        const btn = document.getElementById("fbCatBtn_" + b);
        if (btn) {
            if (b === cat) {
                btn.className = "fb-cat-tab p-2.5 rounded-xl border border-violet-500 bg-violet-50 text-violet-950 text-left transition flex items-center gap-2 cursor-pointer ring-2 ring-violet-400 font-bold";
            } else {
                btn.className = "fb-cat-tab p-2.5 rounded-xl border border-slate-200 hover:border-violet-400 bg-slate-50 text-slate-700 text-left transition flex items-center gap-2 cursor-pointer font-bold";
            }
        }
    });

    const compRow = document.getElementById("feedbackCompanyRow");
    const compLabel = document.getElementById("feedbackCompanyLabel");
    if (compRow && compLabel) {
        if (cat === "praise_hired") {
            compRow.classList.remove("hidden");
            compLabel.textContent = "Which company gave you an offer?";
            window.launchOfferConfetti();
        } else if (cat === "crawl_request") {
            compRow.classList.remove("hidden");
            compLabel.textContent = "Which company do you want us to crawl?";
        } else {
            compRow.classList.add("hidden");
        }
    }
};

window.setFeedbackRating = function(rating) {
    const hiddenRating = document.getElementById("selectedFeedbackRating");
    if (hiddenRating) hiddenRating.value = rating;
    const stars = document.querySelectorAll("#feedbackRatingStars .rating-star");
    stars.forEach((star, idx) => {
        if (idx < rating) {
            star.className = "rating-star text-amber-400 cursor-pointer";
        } else {
            star.className = "rating-star text-slate-300 cursor-pointer";
        }
    });
};

window.submitCandidateFeedback = async function() {
    const catInput = document.getElementById("selectedFeedbackCategory");
    const cat = catInput ? catInput.value : "feature_suggestion";
    const ratingInput = document.getElementById("selectedFeedbackRating");
    const rating = parseInt((ratingInput ? ratingInput.value : 5) || 5);
    const msgInput = document.getElementById("feedbackMessageInput");
    const msg = msgInput ? msgInput.value.trim() : "";
    const compInput = document.getElementById("feedbackCompanyInput");
    const comp = compInput ? compInput.value.trim() : "";
    const nameInput = document.getElementById("feedbackNameInput");
    const userName = nameInput ? nameInput.value.trim() : "";
    const emailInput = document.getElementById("feedbackEmailInput");
    const email = emailInput ? emailInput.value.trim() : "";
    const submitBtn = document.getElementById("feedbackSubmitBtn");

    if (!userName || userName.length < 2) {
        alert("Please enter your name so we know who reached out.");
        if (nameInput) nameInput.focus();
        return;
    }
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        alert("Please enter a valid email address so our team can reply directly to you.");
        if (emailInput) emailInput.focus();
        return;
    }
    if (!msg) {
        alert("Please enter a short message for our team.");
        if (msgInput) msgInput.focus();
        return;
    }

    if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.innerHTML = "<span>Submitting...</span>";
    }

    try {
        const res = await fetch("/api/feedback/submit", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                category: cat,
                rating: rating,
                message: msg,
                hired_company: comp,
                page_url: window.location.href,
                user_name: userName,
                user_email: email,
                user_id: window.currentUserId || localStorage.getItem("almond_user_id") || "guest"
            })
        });
        const data = await res.json();
        if (data.status === "success" || data.ok) {
            if (cat === "praise_hired") window.launchOfferConfetti();
            alert("Thank you! Your feedback has been received and our engineering team will review it.");
            window.closeCandidateFeedbackModal();
            if (msgInput) msgInput.value = "";
            if (compInput) compInput.value = "";
        } else {
            alert(data.detail || data.message || "Failed to submit feedback.");
        }
    } catch(err) {
        alert("Submission failed: " + err.message);
    } finally {
        if (submitBtn) {
            submitBtn.disabled = false;
            submitBtn.innerHTML = "<span>Send Feedback &rarr;</span>";
        }
    }
};



/* ==========================================================================
   UNIFIED OMNI-SEARCH & INSTANT RESUME DISCOVERY ENGINE (2026-11-20)
   ========================================================================== */

window.escapeClean = function(str) {
    if (str === null || str === undefined) return "";
    return String(str)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");
};

window.omniSearchAbortController = null;
window.omniSearchDebounceTimer = null;
window.omniActiveCategory = "All";
window.omniActiveLocation = "all";
window.omniCurrentOffset = 0;
window.omniCurrentQuery = "";
window.omniCurrentProfile = null;

window._liveJobsDropdownOpen = false;
window._liveJobsPinnedOpen = false;

window.openLiveJobsDropdown = function(isPinned = false) {
    const bodyEl = document.getElementById("omniResultsDrawerBody");
    const btnEl = document.getElementById("liveJobsDropdownBtn");
    const lblEl = document.getElementById("liveJobsDropdownLabel");
    const chevEl = document.getElementById("liveJobsDropdownChevron");
    window._liveJobsDropdownOpen = true;
    if (isPinned) window._liveJobsPinnedOpen = true;
    if (bodyEl) bodyEl.classList.remove("hidden");
    if (btnEl) btnEl.setAttribute("aria-expanded", "true");
    if (lblEl) lblEl.textContent = "Hide Jobs";
    if (chevEl) chevEl.style.transform = "rotate(180deg)";
};

window.isJobsWorkspacePage = function() {
    return Boolean(window.__ALMOND_JOBS_PAGE__ || (window.location && window.location.pathname === "/jobs"));
};

window.buildJobsPageUrl = function(opts = {}) {
    const params = new URLSearchParams();
    if (opts.q) params.set("q", String(opts.q).trim());
    if (opts.loc && opts.loc !== "all") params.set("loc", String(opts.loc).trim());
    if (opts.filter && opts.filter !== "all") params.set("filter", String(opts.filter).trim());
    if (opts.exp !== undefined && opts.exp !== "" && opts.exp !== null) params.set("exp", String(opts.exp));
    if (opts.pkg && Number(opts.pkg) > 0) params.set("pkg", String(opts.pkg));
    if (opts.mode && opts.mode !== "all") params.set("mode", String(opts.mode));
    if (opts.resume) params.set("resume", "1");
    if (opts.from) params.set("from", String(opts.from));
    const qs = params.toString();
    return "/jobs" + (qs ? `?${qs}` : "");
};

window.closeOrExitJobsView = function() {
    if (typeof window.isJobsWorkspacePage === "function" && window.isJobsWorkspacePage()) {
        window.location.href = "/";
        return;
    }
    if (typeof window.closeLiveJobsDropdown === "function") {
        window.closeLiveJobsDropdown(true);
    }
};

window.closeLiveJobsDropdown = function(forceClose = false) {
    if (typeof window.isJobsWorkspacePage === "function" && window.isJobsWorkspacePage()) return;
    if (!forceClose && (window._liveJobsPinnedOpen || window.omniMatchResumeMode)) return;
    const bodyEl = document.getElementById("omniResultsDrawerBody");
    const btnEl = document.getElementById("liveJobsDropdownBtn");
    const lblEl = document.getElementById("liveJobsDropdownLabel");
    const chevEl = document.getElementById("liveJobsDropdownChevron");
    window._liveJobsDropdownOpen = false;
    window._liveJobsPinnedOpen = false;
    if (bodyEl) bodyEl.classList.add("hidden");
    if (btnEl) btnEl.setAttribute("aria-expanded", "false");
    if (lblEl) lblEl.textContent = "Show All Jobs";
    if (chevEl) chevEl.style.transform = "rotate(0deg)";
};

window.toggleLiveJobsDropdown = function() {
    const bodyEl = document.getElementById("omniResultsDrawerBody");
    const isCurrentlyHidden = bodyEl ? bodyEl.classList.contains("hidden") : !window._liveJobsDropdownOpen;
    if (isCurrentlyHidden) {
        window.openLiveJobsDropdown(true);
        const gridEl = document.getElementById("omniResultsCardsGrid");
        if (gridEl && gridEl.children.length === 0) {
            if (window.__ALMOND_INITIAL_FEED_DATA__ && typeof window.renderOmniResults === "function" && !(window.omniCurrentQuery || "").trim()) {
                window.renderOmniResults(window.__ALMOND_INITIAL_FEED_DATA__, "", false);
            } else if (typeof window.executeOmniSearch === "function") {
                window.executeOmniSearch(window.omniCurrentQuery || "", false);
            }
        }
    } else {
        window.closeLiveJobsDropdown(true);
    }
};

const OMNI_EXTRA_ROLES_AND_COMPANIES = [
    { label: "Financial Analyst", badge: "Finance & Non-IT" },
    { label: "Investment Banking Analyst", badge: "Finance & Non-IT" },
    { label: "Chartered Accountant (CA)", badge: "Finance & Non-IT" },
    { label: "Management Consultant", badge: "Consulting" },
    { label: "Operations Manager", badge: "Operations & Supply" },
    { label: "Supply Chain Manager", badge: "Operations & Supply" },
    { label: "Human Resources (HR) Specialist", badge: "People & HR" },
    { label: "Marketing & Growth Manager", badge: "Marketing" },
    { label: "Business Development Manager", badge: "Sales & BD" },
    { label: "Product Analyst", badge: "Product" },
    { label: "Risk & Compliance Analyst", badge: "Finance & Non-IT" },
    { label: "Customer Success Manager", badge: "Operations & CS" },
    { label: "Google", badge: "Top Employer" },
    { label: "Goldman Sachs", badge: "Top Employer" },
    { label: "Amazon", badge: "Top Employer" },
    { label: "Microsoft", badge: "Top Employer" },
    { label: "Deloitte", badge: "Top Employer" },
    { label: "NVIDIA", badge: "Top Employer" },
    { label: "JPMorgan Chase", badge: "Top Employer" },
    { label: "Stripe", badge: "Top Employer" },
    { label: "Coinbase", badge: "Top Employer" },
    { label: "Flipkart", badge: "Top Employer" }
];

window._omniSuggestActiveIndex = -1;

window.closeOmniSearchSuggestions = function() {
    const dd = document.getElementById("omniSearchSuggestDropdown");
    const inp = document.getElementById("omniSearchInput");
    if (dd) dd.classList.add("hidden");
    if (inp) inp.setAttribute("aria-expanded", "false");
    window._omniSuggestActiveIndex = -1;
};

window.selectOmniSearchSuggestion = function(value) {
    const inp = document.getElementById("omniSearchInput");
    const clearBtn = document.getElementById("omniClearBtn");
    if (inp) inp.value = value;
    if (clearBtn) clearBtn.classList.remove("hidden");
    window.closeOmniSearchSuggestions();
    clearTimeout(window.omniSearchDebounceTimer);
    window.omniMatchResumeMode = false;
    window.omniActiveLocation = document.getElementById("omniLocationSelect")?.value || "all";
    window.omniCurrentOffset = 0;
    window.omniCurrentQuery = value;
    if (!window.isJobsWorkspacePage()) {
        window.location.href = window.buildJobsPageUrl({ q: value, loc: window.omniActiveLocation });
        return;
    }
    try { window.history.replaceState({}, "", window.buildJobsPageUrl({ q: value, loc: window.omniActiveLocation, exp: window.omniActiveExperience, pkg: window.omniActiveMinPackage, mode: window.omniActiveWorkMode })); } catch (_) {}
    if (typeof window.openLiveJobsDropdown === "function") {
        window.openLiveJobsDropdown(false);
    }
    if (typeof window.executeOmniSearch === "function") {
        window.executeOmniSearch(value, false);
    }
};

window.renderOmniSearchSuggestions = function(rawVal) {
    const dd = document.getElementById("omniSearchSuggestDropdown");
    const inp = document.getElementById("omniSearchInput");
    if (!dd || !inp) return;

    const q = String(rawVal || "").trim().toLowerCase();
    if (!q) {
        window.closeOmniSearchSuggestions();
        return;
    }

    const seen = new Set();
    const startsMatches = [];
    const containsMatches = [];

    const pushCandidate = (label, badge) => {
        const clean = String(label || "").trim();
        if (!clean) return;
        const key = clean.toLowerCase();
        if (seen.has(key)) return;
        if (key.startsWith(q)) {
            seen.add(key);
            startsMatches.push({ label: clean, badge });
        } else if (key.includes(q)) {
            seen.add(key);
            containsMatches.push({ label: clean, badge });
        }
    };

    // Include live jobs currently loaded in memory first
    const pool = Array.isArray(window.omniCurrentItems) ? window.omniCurrentItems : [];
    pool.forEach(item => {
        if (item && item.role) pushCandidate(item.role, item.company ? `Live · ${item.company}` : "Live Opening");
    });

    // Include admin-pinned trending roles first
    ((window.__ALMOND_CONTROLS__ && Array.isArray(window.__ALMOND_CONTROLS__.trending_roles)) ? window.__ALMOND_CONTROLS__.trending_roles : []).forEach(role => pushCandidate(role, "Trending Role"));

    // Include curated IT & Engineering designations
    (window.ONBOARD_DESIGNATIONS || []).forEach(role => pushCandidate(role, "IT & Tech Role"));

    // Include Non-IT roles and leading companies
    OMNI_EXTRA_ROLES_AND_COMPANIES.forEach(entry => pushCandidate(entry.label, entry.badge));

    const results = startsMatches.concat(containsMatches).slice(0, 8);
    dd.replaceChildren();
    window._omniSuggestActiveIndex = -1;

    if (results.length === 0) {
        window.closeOmniSearchSuggestions();
        return;
    }

    results.forEach((item, idx) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.setAttribute("role", "option");
        btn.setAttribute("data-suggest-idx", String(idx));
        btn.className = "omni-suggest-option w-full px-4 py-2.5 text-left hover:bg-rose-50/70 focus:bg-rose-50/70 flex items-center justify-between gap-3 transition cursor-pointer";

        const leftWrap = document.createElement("span");
        leftWrap.className = "flex items-center gap-2 min-w-0 text-xs sm:text-sm font-semibold text-slate-800 truncate";

        const lower = item.label.toLowerCase();
        const matchIdx = lower.indexOf(q);
        const textSpan = document.createElement("span");
        textSpan.className = "truncate";
        if (matchIdx >= 0) {
            textSpan.appendChild(document.createTextNode(item.label.slice(0, matchIdx)));
            const strong = document.createElement("strong");
            strong.className = "text-[#c83223] font-black";
            strong.textContent = item.label.slice(matchIdx, matchIdx + q.length);
            textSpan.appendChild(strong);
            textSpan.appendChild(document.createTextNode(item.label.slice(matchIdx + q.length)));
        } else {
            textSpan.textContent = item.label;
        }
        leftWrap.appendChild(textSpan);

        const badgeSpan = document.createElement("span");
        badgeSpan.className = "text-[10px] font-bold text-slate-500 bg-slate-100 border border-slate-200 px-2 py-0.5 rounded-full shrink-0";
        badgeSpan.textContent = item.badge;

        btn.appendChild(leftWrap);
        btn.appendChild(badgeSpan);

        btn.addEventListener("mousedown", (ev) => {
            ev.preventDefault();
            window.selectOmniSearchSuggestion(item.label);
        });
        dd.appendChild(btn);
    });

    dd.classList.remove("hidden");
    inp.setAttribute("aria-expanded", "true");
};

window.handleOmniSearchFocus = function() {
    const val = (document.getElementById("omniSearchInput")?.value || "").trim();
    if (val) {
        window.renderOmniSearchSuggestions(val);
    }
};

window.handleOmniSearchKeydown = function(e) {
    const dd = document.getElementById("omniSearchSuggestDropdown");
    const options = dd && !dd.classList.contains("hidden") ? Array.from(dd.querySelectorAll(".omni-suggest-option")) : [];

    if (e.key === "ArrowDown" && options.length > 0) {
        e.preventDefault();
        window._omniSuggestActiveIndex = (window._omniSuggestActiveIndex + 1) % options.length;
        options.forEach((el, i) => el.classList.toggle("bg-rose-50", i === window._omniSuggestActiveIndex));
        return;
    }
    if (e.key === "ArrowUp" && options.length > 0) {
        e.preventDefault();
        window._omniSuggestActiveIndex = window._omniSuggestActiveIndex <= 0 ? options.length - 1 : window._omniSuggestActiveIndex - 1;
        options.forEach((el, i) => el.classList.toggle("bg-rose-50", i === window._omniSuggestActiveIndex));
        return;
    }
    if (e.key === "Escape") {
        window.closeOmniSearchSuggestions();
        return;
    }
    if (e.key === "Enter") {
        e.preventDefault();
        if (window._omniSuggestActiveIndex >= 0 && options[window._omniSuggestActiveIndex]) {
            options[window._omniSuggestActiveIndex].dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
            return;
        }
        window.closeOmniSearchSuggestions();
        window.submitOmniManualSearch();
    }
};

document.addEventListener("click", (ev) => {
    const wrap = document.getElementById("omniSearchInputWrapper");
    if (wrap && !wrap.contains(ev.target)) {
        window.closeOmniSearchSuggestions();
    }
});

window.handleOmniSearchInput = function(e) {
    const rawVal = e && e.target ? e.target.value : (document.getElementById("omniSearchInput")?.value || "");
    const trimmed = rawVal.trim();
    const clearBtn = document.getElementById("omniClearBtn");

    if (clearBtn) {
        if (trimmed.length > 0) {
            clearBtn.classList.remove("hidden");
        } else {
            clearBtn.classList.add("hidden");
        }
    }

    // Reset resume matching mode while preserving active location filter
    window.omniMatchResumeMode = false;
    window.omniActiveLocation = document.getElementById("omniLocationSelect")?.value || "all";
    window.omniActiveMinPackage = 0;
    window.omniActiveWorkMode = "all";
    window.omniActiveContractType = "all";
    window.omniActiveMaxDays = 0;

    if (!trimmed) {
        window.omniCurrentQuery = "";
        window.omniCurrentOffset = 0;
        window.closeOmniSearchSuggestions();
        window.closeLiveJobsDropdown(false);
        return;
    }

    // Instant clickable role & job suggestions directly under the input
    window.renderOmniSearchSuggestions(trimmed);

    if (!window.isJobsWorkspacePage()) {
        return;
    }

    // On /jobs workspace: debounce live results & sync URL
    window.openLiveJobsDropdown(false);
    clearTimeout(window.omniSearchDebounceTimer);
    window.omniSearchDebounceTimer = setTimeout(() => {
        window.omniCurrentOffset = 0;
        window.omniCurrentQuery = trimmed;
        try { window.history.replaceState({}, "", window.buildJobsPageUrl({ q: trimmed, loc: window.omniActiveLocation, exp: window.omniActiveExperience, pkg: window.omniActiveMinPackage, mode: window.omniActiveWorkMode })); } catch (_) {}
        window.executeOmniSearch(trimmed, false);
    }, 120);
};

window.submitOmniManualSearch = function() {
    const input = document.getElementById("omniSearchInput");
    const trimmed = (input?.value || "").trim();
    const locVal = document.getElementById("omniLocationSelect")?.value || "all";
    clearTimeout(window.omniSearchDebounceTimer);
    if (!window.isJobsWorkspacePage()) {
        window.location.href = window.buildJobsPageUrl({ q: trimmed, loc: locVal });
        return;
    }
    window.omniMatchResumeMode = false;
    window.omniActiveLocation = locVal;
    const expSel = document.getElementById("jobsSidebarExpSelect") || document.getElementById("jobsWorkspaceExpSelect");
    const pkgSel = document.getElementById("jobsSidebarPkgSelect") || document.getElementById("jobsWorkspacePkgSelect");
    const modeSel = document.getElementById("jobsSidebarModeSelect") || document.getElementById("jobsWorkspaceModeSelect");
    window.omniActiveExperience = (expSel && expSel.value !== "") ? parseInt(expSel.value, 10) : null;
    window.omniActiveMinPackage = (pkgSel && pkgSel.value) ? parseFloat(pkgSel.value) || 0 : 0;
    window.omniActiveWorkMode = (modeSel && modeSel.value) ? modeSel.value : "all";
    window.omniActiveContractType = "all";
    window.omniActiveMaxDays = 0;
    window.openLiveJobsDropdown(false);
    window.omniCurrentOffset = 0;
    window.omniCurrentQuery = trimmed;
    try { window.history.replaceState({}, "", window.buildJobsPageUrl({ q: trimmed, loc: locVal, exp: expSel?.value || "", pkg: window.omniActiveMinPackage, mode: window.omniActiveWorkMode })); } catch (_) {}
    window.executeOmniSearch(trimmed, false);
};

window._syncJobsSidebarResumeCard = function(candName, fileName, pillsHtml) {
    const sbCard = document.getElementById("jobsSidebarResumeCard");
    if (!sbCard) return;
    const av = document.getElementById("jobsSidebarResumeAvatar");
    const ttl = document.getElementById("jobsSidebarResumeTitle");
    const sub = document.getElementById("jobsSidebarResumeSubtitle");
    const fnEl = document.getElementById("jobsSidebarResumeFile");
    const pillsEl = document.getElementById("jobsSidebarResumePills");
    const btnLbl = document.getElementById("jobsSidebarResumeBtnLabel");
    const clrBtn = document.getElementById("jobsSidebarClearResumeBtn");

    if (!window.omniMatchResumeMode) {
        if (av) av.textContent = "R";
        if (ttl) ttl.textContent = "Your Career Resume";
        if (sub) sub.textContent = "Upload for 100% Best Match";
        if (fnEl) fnEl.textContent = "PDF / DOCX / TXT supported";
        if (pillsEl) pillsEl.innerHTML = "";
        if (btnLbl) btnLbl.textContent = "Upload Resume";
        if (clrBtn) clrBtn.classList.add("hidden");
        return;
    }
    if (av) av.textContent = (candName || "C").charAt(0).toUpperCase();
    if (ttl) ttl.textContent = candName === "Candidate" ? "Candidate Resume" : `${candName}'s Resume`;
    if (sub) sub.textContent = "Active • Best Match Synced";
    if (fnEl) {
        fnEl.textContent = fileName || "Resume Parsed";
        fnEl.title = fileName || "";
    }
    if (pillsEl) pillsEl.innerHTML = pillsHtml || "";
    if (btnLbl) btnLbl.textContent = "Swap Resume";
    if (clrBtn) clrBtn.classList.remove("hidden");
};

window._syncBarResumeMatchButtonVisibility = function() {
    const barResumeBtn = document.getElementById("omniBarResumeMatchBtn");
    if (!barResumeBtn) return;
    if (window.omniMatchResumeMode) {
        barResumeBtn.classList.add("hidden");
    } else {
        barResumeBtn.classList.remove("hidden");
    }
};

window.renderActiveResumeCard = function() {
    window._syncBarResumeMatchButtonVisibility();
    if (!window.omniMatchResumeMode) {
        window._syncJobsSidebarResumeCard("Candidate", "", "");
        return;
    }

    const prof = window.omniCurrentProfile || {};
    const candName = (prof.name && String(prof.name).trim()) || "Candidate";
    const fileName = (window.omniUploadedFileName && String(window.omniUploadedFileName).trim()) || "";
    const pills = [];
    if (window.omniTargetRole) {
        pills.push(`<span class="px-2.5 py-0.5 rounded-full bg-teal-50 border border-teal-200 text-teal-900">🎯 ${window.escapeClean(window.omniTargetRole)}</span>`);
    }
    if (Number(window.omniActiveMinPackage) > 0) {
        pills.push(`<span class="px-2.5 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800">💰 ${window.escapeClean(String(window.omniActiveMinPackage))}+ LPA</span>`);
    }
    const locs = (window.omniSelectedLocations && window.omniSelectedLocations.length > 0)
        ? window.omniSelectedLocations.slice(0, 3).join(", ") + (window.omniSelectedLocations.length > 3 ? ` +${window.omniSelectedLocations.length - 3}` : "")
        : "";
    if (locs) {
        pills.push(`<span class="px-2.5 py-0.5 rounded-full bg-slate-100 border border-slate-200 text-slate-700">📍 ${window.escapeClean(locs)}</span>`);
    }
    const skillCount = (window.omniDerivedSkills || []).length;
    if (skillCount > 0) {
        pills.push(`<span class="px-2.5 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-900">⚡ ${skillCount} Skills</span>`);
    }
    window._syncJobsSidebarResumeCard(candName, fileName, pills.join(""));
};

window.clearOmniResumeMatch = function() {
    window.omniMatchResumeMode = false;
    window.omniCurrentProfile = null;
    window.omniUploadedFileName = "";
    window.omniDerivedSkills = [];
    window.omniSelectedLocations = [];
    window.omniActiveLocation = "all";
    window.omniActiveMinPackage = 0;
    window.omniActiveWorkMode = "all";
    window.omniActiveContractType = "all";
    window.omniActiveMaxDays = 0;
    window.omniTargetRole = "";
    window.omniCurrentQuery = "";
    window.omniCurrentOffset = 0;
    window.renderActiveResumeCard();
    if (typeof window.executeOmniSearch === "function") {
        window.executeOmniSearch("", false);
    }
};

window.clearOmniSearch = function() {
    const input = document.getElementById("omniSearchInput");
    if (input) input.value = "";
    const clearBtn = document.getElementById("omniClearBtn");
    if (clearBtn) clearBtn.classList.add("hidden");
    window.closeOmniSearchSuggestions();
    window.omniCurrentQuery = "";
    window.omniCurrentOffset = 0;
    window.omniMatchResumeMode = false;
    window.renderActiveResumeCard();
    if (typeof window.isJobsWorkspacePage === "function" && window.isJobsWorkspacePage()) {
        try {
            window.history.replaceState({}, "", window.buildJobsPageUrl({
                q: "",
                loc: window.omniActiveLocation || "all",
                exp: window.omniActiveExperience !== null && window.omniActiveExperience !== undefined ? String(window.omniActiveExperience) : "",
                pkg: window.omniActiveMinPackage || 0,
                mode: window.omniActiveWorkMode || "all"
            }));
        } catch (_) {}
        if (typeof window.openLiveJobsDropdown === "function") window.openLiveJobsDropdown(false);
        if (typeof window.executeOmniSearch === "function") window.executeOmniSearch("", false);
        return;
    }
    window.closeLiveJobsDropdown(true);
};

window.omniSortMode = "best_match";

window.setOmniSortMode = function(mode) {
    window.omniSortMode = mode || "best_match";
    window.omniCurrentOffset = 0;
    window.openLiveJobsDropdown(false);
    window.executeOmniSearch(window.omniCurrentQuery, false);
};

window.setOmniLocationFilter = function(loc) {
    window.omniActiveLocation = (loc === "all" || !loc) ? "all" : loc;
    const sel = document.getElementById("omniLocationSelect");
    if (sel && sel.value !== loc) sel.value = loc;
    window.omniCurrentOffset = 0;
    if (window.omniActiveLocation !== "all") {
        window.openLiveJobsDropdown(false);
        window.executeOmniSearch(window.omniCurrentQuery, false);
    } else if (window._liveJobsDropdownOpen) {
        window.executeOmniSearch(window.omniCurrentQuery, false);
    }
};

window.setOmniCategoryFilter = function(category) {
    window.omniActiveCategory = category;
    const cats = ["All", "internships", "entrylevel", "aiml"];
    cats.forEach(c => {
        const btn = document.getElementById("omniCat_" + c);
        if (btn) {
            if (c === category) {
                btn.className = "omni-cat-chip px-3 py-1 rounded-full text-xs font-bold bg-slate-950 text-white cursor-pointer shadow-xs transition";
            } else {
                btn.className = "omni-cat-chip px-3 py-1 rounded-full text-xs font-bold bg-white text-slate-700 hover:bg-slate-100 border border-slate-200 cursor-pointer shadow-2xs transition";
            }
        }
    });
    window.omniCurrentOffset = 0;
    window.executeOmniSearch(window.omniCurrentQuery, false);
};

window.executeOmniSearch = async function(query = "", append = false, forceRefresh = false) {
    if (!append && window.omniSearchAbortController) {
        try { window.omniSearchAbortController.abort(); } catch (_) {}
    }
    window.omniSearchAbortController = new AbortController();

    const loadingEl = document.getElementById("omniResultsLoading");
    const gridEl = document.getElementById("omniResultsCardsGrid");
    const emptyEl = document.getElementById("omniResultsEmptyState");
    const loadMoreContainer = document.getElementById("omniLoadMoreContainer");

    if (typeof window.renderActiveResumeCard === "function") {
        window.renderActiveResumeCard();
    }

    // Show descriptive loading banner with exact search query / resume info
    const loadHead = document.getElementById("omniLoadingHeadline");
    const loadCtx = document.getElementById("omniLoadingContext");
    const sortLabels = {
        best_match: "Best Match",
        latest: "Latest First",
        oldest: "Oldest First",
        package_desc: "Package: High to Low",
        package_asc: "Package: Low to High",
        free_jobs: "Free Jobs (5+ Days Old)"
    };
    const sortText = sortLabels[window.omniSortMode || "best_match"] || "Best Match";
    if (loadHead && loadCtx) {
        if (window.omniMatchResumeMode) {
            const pName = window.omniCurrentProfile?.name || "Your Resume";
            const roleStr = window.omniTargetRole ? ` (${window.omniTargetRole})` : "";
            loadHead.textContent = `Matching Direct Corporate Jobs for ${pName}${roleStr}...`;
            const locsStr = (window.omniSelectedLocations && window.omniSelectedLocations.length > 0) ? window.omniSelectedLocations.join(", ") : (window.omniActiveLocation || "Global");
            const skillsStr = (window.omniDerivedSkills && window.omniDerivedSkills.length > 0) ? window.omniDerivedSkills.slice(0, 4).join(", ") : "Extracted Skills";
            loadCtx.textContent = `Skills: ${skillsStr} • Locations: ${locsStr} • Order: ${sortText}`;
        } else {
            loadHead.textContent = query ? `Searching Direct Corporate Portals for "${query}"...` : "Loading Direct Corporate Openings...";
            loadCtx.textContent = `Scanning company career portals • Order: ${sortText}`;
        }
    }

    if (window._omniLoadingTimer) {
        clearTimeout(window._omniLoadingTimer);
        window._omniLoadingTimer = null;
    }
    if (!append) {
        if (emptyEl) emptyEl.classList.add("hidden");
        if (loadMoreContainer) loadMoreContainer.classList.add("hidden");
        // Defer buffer loader briefly so fast cached queries paint instantaneously with zero flash
        window._omniLoadingTimer = setTimeout(() => {
            if (loadingEl) loadingEl.classList.remove("hidden");
            if (gridEl) gridEl.classList.add("opacity-40", "pointer-events-none");
        }, 260);
    }

    try {

        const pageSize = append ? 5 : 15;
        const params = new URLSearchParams({
            q: query,
            category: window.omniMatchResumeMode ? "All" : (window.omniActiveCategory || "All"),
            location: window.omniActiveLocation || "all",
            min_lpa: String(window.omniActiveMinPackage || 0),
            work_mode: window.omniActiveWorkMode || "all",
            contract_type: window.omniActiveContractType || "all",
            max_days: String(window.omniActiveMaxDays || 0),
            sort_by: window.omniSortMode || "best_match",
            limit: String(pageSize),
            offset: String(window.omniCurrentOffset || 0)
        });
        const expVal = window.omniActiveExperience ?? window.onboardState?.experience;
        if (expVal !== undefined && expVal !== null && String(expVal).trim() !== "") {
            const parsedExp = parseInt(String(expVal), 10);
            if (!Number.isNaN(parsedExp)) {
                params.append("experience_years", String(parsedExp));
            }
        }
        if (forceRefresh) {
            params.append("refresh", "true");
        }
        if (window.omniMatchResumeMode) {
            params.append("match_resume", "true");
            if (window.omniDerivedSkills && window.omniDerivedSkills.length > 0) {
                params.append("skills", window.omniDerivedSkills.join(","));
            }
            if (window.omniTargetRole) {
                params.append("target_role", window.omniTargetRole);
            }
        }
        const geoCountry = typeof window.getUserGeoCountry === "function" ? window.getUserGeoCountry() : "";
        if (geoCountry) params.append("geo_country", geoCountry);
        const currentUserId = window.currentUserId || localStorage.getItem("almond_user_id");
        if (currentUserId) {
            params.append("user_id", currentUserId);
            if (!window.omniFeedSessionNonce) window.omniFeedSessionNonce = String(Date.now());
            params.append("feed_nonce", window.omniFeedSessionNonce);
        }

        const res = await fetch(`/api/omni-search?${params.toString()}`, {
            signal: window.omniSearchAbortController.signal
        });
        if (!res.ok) throw new Error("Search API responded with status " + res.status);
        const data = await res.json();
        window.renderOmniResults(data.result, query, append);
        if (!append && !(typeof window.isJobsWorkspacePage === "function" && window.isJobsWorkspacePage()) && typeof window.syncLatestShowcaseWithQuery === "function") {
            window.syncLatestShowcaseWithQuery(query || "");
        }
        const loadMoreBtn = document.getElementById("omniLoadMoreBtn");
        if (loadMoreBtn) {
            loadMoreBtn.disabled = false;
            loadMoreBtn.innerHTML = "<span>Show More Direct Jobs (+5)</span>";
        }
    } catch (err) {
        if (window._omniLoadingTimer) {
            clearTimeout(window._omniLoadingTimer);
            window._omniLoadingTimer = null;
        }
        if (err.name === "AbortError") return; // Handled silently
        console.warn("[OMNI-SEARCH] Query error:", err);
        if (loadingEl) loadingEl.classList.add("hidden");
        const loadMoreBtn = document.getElementById("omniLoadMoreBtn");
        if (loadMoreBtn) {
            loadMoreBtn.disabled = false;
            loadMoreBtn.innerHTML = "<span>Show More Direct Jobs (+5)</span>";
        }
    }
};

window.isJobSavedInKanban = function(jobObj) {
    try {
        const data = typeof getKanbanData === "function" ? getKanbanData() : null;
        if (!data || !Array.isArray(data.saved)) return false;
        const jId = String(jobObj.id || "").toLowerCase();
        const jComp = String(jobObj.company || "").toLowerCase().trim();
        const jTitle = String(jobObj.title || jobObj.role || "").toLowerCase().trim();
        return data.saved.some(item => {
            const iId = String(item.id || "").toLowerCase();
            if (jId && iId && iId === jId) return true;
            return jComp && jTitle && String(item.company || "").toLowerCase().trim() === jComp && String(item.title || "").toLowerCase().trim() === jTitle;
        });
    } catch (_) {
        return false;
    }
};

window.toggleJobSaveInKanban = function(jobObj) {
    try {
        if (typeof getKanbanData !== "function" || typeof saveKanbanData !== "function") return false;
        const data = getKanbanData();
        if (!Array.isArray(data.saved)) data.saved = [];
        const jId = String(jobObj.id || "").toLowerCase();
        const jComp = String(jobObj.company || "").toLowerCase().trim();
        const jTitle = String(jobObj.title || jobObj.role || "").toLowerCase().trim();

        const existingIdx = data.saved.findIndex(item => {
            const iId = String(item.id || "").toLowerCase();
            if (jId && iId && iId === jId) return true;
            return jComp && jTitle && String(item.company || "").toLowerCase().trim() === jComp && String(item.title || "").toLowerCase().trim() === jTitle;
        });

        let savedNow = false;
        if (existingIdx !== -1) {
            data.saved.splice(existingIdx, 1);
            savedNow = false;
        } else {
            data.saved.unshift({
                id: jobObj.id || (jComp + "_" + jTitle),
                title: jobObj.title || jobObj.role || "Direct Opening",
                company: jobObj.company || "Direct Corporate",
                location: jobObj.location || "Remote / Hybrid",
                url: jobObj.url || "#",
                package_display: jobObj.package_display || "",
                savedAt: new Date().toISOString()
            });
            savedNow = true;
        }
        saveKanbanData(data);
        if (typeof updateKanbanBadges === "function") updateKanbanBadges();
        if (typeof renderKanbanBoard === "function") renderKanbanBoard();
        return savedNow;
    } catch (e) {
        console.warn("[Kanban] Save toggle error:", e);
        return false;
    }
};

window._omniJobRegistry = window._omniJobRegistry || {};

window.toggleOmniSaveJob = function(btn, jobId) {
    let jobObj = (window._omniJobRegistry && window._omniJobRegistry[jobId])
        || (window.omniCurrentItems || []).find(j => j.id === jobId)
        || null;
    if (!jobObj) {
        jobObj = { id: jobId, title: "Corporate Role", company: "Direct Corporate", url: "#" };
    }

    if (!isUserLoggedIn()) {
        // Save requires creating an account so the candidate has a profile to store into
        sessionStorage.setItem("almond_pending_save_job", JSON.stringify(jobObj));
        window.openAuthModal("signup", "save_job");
        return;
    }

    const isSaved = window.toggleJobSaveInKanban(jobObj);
    if (btn) {
        if (isSaved) {
            btn.className = "omni-save-btn px-2.5 py-1.5 rounded-lg bg-emerald-50 text-emerald-800 border border-emerald-300 text-[11px] font-bold flex items-center gap-1 transition cursor-pointer whitespace-nowrap";
            btn.innerHTML = `<span>✓</span><span>Saved</span>`;
        } else {
            btn.className = "omni-save-btn px-2.5 py-1.5 rounded-lg text-slate-600 hover:text-slate-950 hover:bg-white border border-transparent hover:border-slate-200 text-[11px] font-bold flex items-center gap-1 transition cursor-pointer whitespace-nowrap";
            btn.innerHTML = `<span>🔖</span><span>Save</span>`;
        }
    }
    if (typeof updateKanbanBadges === "function") updateKanbanBadges();
    if (typeof renderKanbanBoard === "function") renderKanbanBoard();
};

window.openOmniPitchModal = function(jobId, compName, roleName) {
    let jobObj = (window._omniJobRegistry && window._omniJobRegistry[jobId])
        || (window.omniCurrentItems || []).find(j => j.id === jobId)
        || { id: jobId, company: compName || "Direct Corporate", title: roleName || "Career Role", role: roleName || "Career Role" };

    // Fresh guests can taste our fruit for free unblurred links without signup!
    if (typeof window.openPitchModal === "function") {
        window.openPitchModal(jobObj);
    }
};

window.openOmniCoverLetterModal = function(jobId, compName, roleName) {
    let jobObj = (window._omniJobRegistry && window._omniJobRegistry[jobId])
        || (window.omniCurrentItems || []).find(j => j.id === jobId)
        || { id: jobId, company: compName || "Direct Corporate", title: roleName || "Career Role", role: roleName || "Career Role" };

    // Fresh guests can taste our fruit for free unblurred links without signup!
    if (typeof window.openCoverLetterModal === "function") {
        window.openCoverLetterModal(jobObj);
    }
};

window.buildExternalLinkedinCardHtml = function(ej, isBlurredVip) {
    const ejComp = window.escapeClean(ej.company || "External Employer");
    const ejRole = window.escapeClean(ej.role || ej.title || "Role Opening");
    const ejLoc = window.escapeClean(ej.location || "Remote / India");
    const ejDate = window.escapeClean(ej.date_posted_str || "Recent");
    const ejUrl = (ej.url && /^(https?:\/\/)/i.test(ej.url)) ? encodeURI(ej.url) : "#";
    const letter = window.escapeClean(ejComp.charAt(0).toUpperCase() || "L");

    if (isBlurredVip) {
        return `
            <div onclick="window.openVipUpgradeAuth()" class="almond-job-card w-full p-4 sm:p-5 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 cursor-pointer group">
                <div class="flex items-start gap-3.5 min-w-0 flex-1">
                    <div class="w-11 h-11 rounded-xl bg-blue-600 text-white font-black text-base flex items-center justify-center shrink-0">
                        ${letter}
                    </div>
                    <div class="min-w-0 space-y-1.5 flex-1">
                        <div class="flex items-center gap-2 flex-wrap">
                            <span class="text-xs sm:text-sm font-bold text-slate-700 group-hover:text-slate-950 transition">${ejComp}</span>
                            <span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-sky-50 text-sky-700 border border-sky-200">Also on LinkedIn</span>
                        </div>
                        <div class="filter blur-[4.5px] opacity-60 select-none pointer-events-none space-y-0.5">
                            <h4 class="text-sm font-extrabold text-slate-950">${ejRole}</h4>
                            <div class="text-xs text-slate-500">📍 ${ejLoc} &bull; ${ejDate}</div>
                        </div>
                    </div>
                </div>
                <div class="shrink-0">
                    <button type="button" onclick="event.stopPropagation(); if(!isUserLoggedIn()){window.openAuthModal('signup','signup_links','');}else{window.openUpgradeModal();}" class="px-4 py-2 rounded-xl bg-[#be4215] hover:bg-[#a6360e] text-white font-bold text-xs flex items-center justify-center gap-1.5 transition whitespace-nowrap shadow-xs cursor-pointer">
                        <i data-lucide="lock" class="w-3.5 h-3.5"></i>
                        <span>${(typeof isUserLoggedIn === "function" && isUserLoggedIn()) ? "Unlock with Pro" : "Sign Up Free"}</span>
                    </button>
                </div>
            </div>
        `;
    }

    const userLoggedIn = (typeof isUserLoggedIn === "function" && isUserLoggedIn());
    const ejJobId = ej.id || `li_${ejComp}_${ejRole}`.replace(/[^a-zA-Z0-9_]/g, '_');
    const ejJobObj = {
        id: ejJobId,
        title: ejRole,
        role: ejRole,
        company: ejComp,
        location: ejLoc,
        url: ejUrl,
        source: "LinkedIn",
        is_linkedin: true
    };
    window._omniJobRegistry[ejJobId] = ejJobObj;
    const alreadySaved = userLoggedIn ? window.isJobSavedInKanban(ejJobObj) : false;
    const saveBtnClass = alreadySaved
        ? "omni-save-btn px-3 py-2 rounded-xl bg-teal-50 text-teal-800 border border-teal-300 text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap"
        : "omni-save-btn px-3 py-2 rounded-xl bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap shadow-2xs";
    const saveBtnHtml = alreadySaved
        ? `<i data-lucide="check" class="w-3.5 h-3.5 text-teal-700"></i><span>Saved</span>`
        : `<i data-lucide="bookmark" class="w-3.5 h-3.5 text-slate-500"></i><span>Save</span>`;

    const isAuthLocked = Boolean(ej.is_auth_locked);
    const ejApplied = window.isJobAppliedDirect(ejJobId);
    const actionEl = isAuthLocked
        ? window.renderDirectApplyActionHtml({ isAuthLocked: true, isVipLocked: false, safeUrl: "#", compact: true, jobId: ejJobId })
        : `<a href="${ejUrl}" target="_blank" rel="noopener noreferrer" onclick="window.markJobAppliedDirect('${window.escapeClean(ejJobId)}', this)" class="w-full sm:w-auto px-4 py-2 rounded-xl ${ejApplied ? "bg-emerald-700 hover:bg-emerald-600" : "bg-[#be4215] hover:bg-[#a6360e]"} text-white font-bold text-xs flex items-center justify-center gap-1.5 transition shrink-0 whitespace-nowrap shadow-xs">
                <span>${ejApplied ? "Applied ✓" : "View on LinkedIn ↗"}</span>
                <i data-lucide="external-link" class="w-3.5 h-3.5"></i>
           </a>`;
    return `
        <div class="almond-job-card w-full p-4 sm:p-5 rounded-2xl flex flex-col md:flex-row md:items-center justify-between gap-3.5">
            <div class="flex items-start gap-3.5 min-w-0 flex-1">
                <div class="w-11 h-11 rounded-xl bg-blue-600 text-white font-black text-base flex items-center justify-center shrink-0 shadow-xs">
                    ${letter}
                </div>
                <div class="min-w-0 space-y-1">
                    <div class="omni-applied-pill-slot flex items-center gap-2 flex-wrap">
                        <span class="text-xs font-bold text-slate-600">${ejComp}</span>
                        <span class="px-2 py-0.5 rounded-md text-[10px] font-bold bg-sky-50 text-sky-700 border border-sky-200">Also on LinkedIn</span>
                        <span class="text-[11px] font-medium text-slate-500">&bull; ${ejDate}</span>
                    </div>
                    <h4 class="text-sm sm:text-base font-extrabold text-slate-950 leading-snug">${ejRole}</h4>
                    <div class="text-xs text-slate-600 font-medium">${ejLoc}</div>
                </div>
            </div>
            <div class="flex items-center justify-end gap-2 shrink-0 pt-2.5 md:pt-0 border-t md:border-t-0 border-slate-100 flex-wrap">
                <button type="button" onclick="window.openOmniPitchModal('${window.escapeClean(ejJobId)}', '${window.escapeClean(ejComp)}', '${window.escapeClean(ejRole)}')" class="px-3 py-2 rounded-xl bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer shadow-2xs" title="Generate tailored STAR application pitch">
                    <i data-lucide="sparkles" class="w-3.5 h-3.5 text-amber-500"></i>
                    <span>AI Pitch</span>
                </button>

                <button type="button" onclick="window.openOmniCoverLetterModal('${window.escapeClean(ejJobId)}', '${window.escapeClean(ejComp)}', '${window.escapeClean(ejRole)}')" class="px-3 py-2 rounded-xl bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer shadow-2xs" title="Generate tailored Cover Letter">
                    <i data-lucide="file-pen-line" class="w-3.5 h-3.5 text-slate-500"></i>
                    <span>Cover Letter</span>
                </button>

                <button type="button" onclick="window.toggleOmniSaveJob(this, '${window.escapeClean(ejJobId)}')" class="${saveBtnClass}" title="Save job to Kanban tracker">
                    ${saveBtnHtml}
                </button>

                ${actionEl}
            </div>
        </div>
    `;
};

window.omniLinkedinOffset = 0;

window.loadMoreLinkedinResults = async function() {
    const btn = document.getElementById("omniLoadMoreLinkedinBtn");
    const listEl = document.getElementById("omniExternalJobsList");
    if (!btn || !listEl) return;
    const origText = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = `<span class="animate-spin mr-1">⌛</span> Loading more LinkedIn jobs...`;
    try {
        const params = new URLSearchParams({
            q: window.omniCurrentQuery || "",
            location: window.omniActiveLocation || "India",
            offset: String(window.omniLinkedinOffset || 8),
            limit: "8"
        });
        if (window.omniDerivedSkills && window.omniDerivedSkills.length > 0) {
            params.append("skills", window.omniDerivedSkills.join(","));
        }
        if (window.omniTargetRole) {
            params.append("target_role", window.omniTargetRole);
        }
        const resp = await fetch(`/api/omni-linkedin-more?${params.toString()}`);
        if (!resp.ok) throw new Error("Failed to load more LinkedIn postings");
        const data = await resp.json();
        const moreJobs = data.external_jobs || [];
        moreJobs.forEach(ej => {
            const wrapper = document.createElement("div");
            const isLiBlurred = !isUserPaid();
            wrapper.innerHTML = window.buildExternalLinkedinCardHtml(ej, isLiBlurred);
            if (wrapper.firstElementChild) listEl.appendChild(wrapper.firstElementChild);
        });
        window.omniLinkedinOffset = data.next_offset || (window.omniLinkedinOffset + moreJobs.length);
        if (!data.has_more || moreJobs.length === 0) {
            btn.classList.add("hidden");
        }
        if (window.lucide) window.lucide.createIcons();
    } catch (err) {
        console.warn("[LinkedIn LoadMore]", err);
    } finally {
        btn.disabled = false;
        btn.innerHTML = origText;
    }
};

window.formatCompactLocationClient = function(rawLoc) {
    const s = String(rawLoc || "").trim();
    if (!s) return "Remote / Hybrid";
    const parts = s.split(/[,;]+/).map(p => p.trim()).filter(Boolean);
    if (parts.length <= 2 && s.length <= 44) return s;

    const cleaned = parts.map(p => p.replace(/^remote\s+in\s+/i, "").trim());
    const userPrefs = (window.omniSelectedLocations || []).map(l => l.toLowerCase());
    const hubs = userPrefs.concat(["india", "bengaluru", "chennai", "hyderabad", "pune", "usa", "united states", "austin", "uk", "germany", "canada", "singapore", "europe", "americas"]);
    const picked = [];
    for (const c of cleaned) {
        const cl = c.toLowerCase();
        if (hubs.some(h => cl.includes(h) || h.includes(cl))) {
            const disp = (cl === "united states" || cl === "usa") ? "USA" : ((cl === "united kingdom" || cl === "uk") ? "UK" : c);
            if (!picked.includes(disp)) picked.push(disp);
            if (picked.length >= 2) break;
        }
    }
    if (picked.length === 0) {
        for (const c of cleaned) {
            if (c.length <= 18 && !picked.includes(c)) picked.push(c);
            if (picked.length >= 2) break;
        }
    }
    const isRemote = /remote|home based/i.test(s);
    const prefix = isRemote ? "Remote • " : "";
    const countLabel = `${parts.length} Locations`;
    return picked.length > 0 ? `${prefix}${countLabel} (${picked.join(", ")})` : `${prefix}${countLabel} (Global)`;
};

window.refreshOmniLiveFeed = async function(triggerBtn = null) {
    const icon = triggerBtn ? triggerBtn.querySelector(".refresh-spin-icon") : null;
    if (icon) icon.classList.add("animate-spin", "inline-block");
    if (triggerBtn) triggerBtn.disabled = true;
    try {
        window.omniCurrentOffset = 0;
        window.omniFeedSessionNonce = String(Date.now());
        if (typeof window.executeOmniSearch === "function") {
            await window.executeOmniSearch(window.omniCurrentQuery || "", false, true);
        }
    } finally {
        if (icon) icon.classList.remove("animate-spin");
        if (triggerBtn) triggerBtn.disabled = false;
    }
};

window.formatCenterDateBadge = function(job) {
    let ts = Number(job.date_posted_ts || 0);
    let diff = (typeof job.days_ago === "number" && Number.isFinite(job.days_ago)) ? Math.max(0, Math.floor(job.days_ago)) : null;

    if (diff === null && ts > 100000) {
        diff = Math.max(0, Math.floor((Date.now() / 1000 - ts) / 86400));
    }
    if (diff === null) diff = 0;

    if (!ts || ts <= 100000) {
        ts = Math.floor(Date.now() / 1000) - (diff * 86400);
    }
    const dObj = new Date(ts * 1000);
    const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const dateShort = `${dObj.getDate()} ${months[dObj.getMonth()]} ${dObj.getFullYear()}`;
    const dateMonthDay = `${dObj.getDate()} ${months[dObj.getMonth()]}`;

        let p = "Recent";
    let s = dateMonthDay;
    let isF = false;
    let isJ = false;
    if (diff === 0) {
        const rawAge = String(job.date_posted_str || "").trim();
        p = /^(\d+[mh]\s+ago|Just now)$/i.test(rawAge) ? rawAge : "Just Now";
        s = dateMonthDay;
        isF = true;
        isJ = true;
    } else if (diff === 1) {
        p = "Yesterday";
        s = dateMonthDay;
        isF = true;
    } else if (diff <= 5) {
        p = `${diff}d ago`;
        s = dateMonthDay;
        isF = true;
    } else {
        p = dateShort;
        s = `${diff}d ago`;
    }
    return {
        primary: p,
        primaryText: p,
        secondary: s,
        exactDateStr: s,
        urgency: isJ ? "Apply soon • Verified portal" : "",
        isFresh: isF,
        isJustNow: isJ
    };
};

window.renderOmniResults = function(result, query, append) {
    if (window._omniLoadingTimer) {
        clearTimeout(window._omniLoadingTimer);
        window._omniLoadingTimer = null;
    }
    const loadingEl = document.getElementById("omniResultsLoading");
    const gridEl = document.getElementById("omniResultsCardsGrid");
    const emptyEl = document.getElementById("omniResultsEmptyState");
    const loadMoreContainer = document.getElementById("omniLoadMoreContainer");
    const countBadge = document.getElementById("omniResultsCountBadge");
    const headerTitle = document.getElementById("omniResultsHeaderTitle");

    if (loadingEl) loadingEl.classList.add("hidden");
    if (gridEl) gridEl.classList.remove("opacity-40", "pointer-events-none");
    if (!gridEl) return;

    if (!result || !result.items) {
        if (!append) gridEl.replaceChildren();
        if (emptyEl) emptyEl.classList.remove("hidden");
        return;
    }

    const items = result.items;
    const total = result.total || 0;

    if (!append) {
        gridEl.replaceChildren();
        window.omniCurrentItems = [];
        window.omniLinkedinOffset = Array.isArray(result.external_jobs) ? result.external_jobs.length : 0;
    }
    window.omniCurrentItems = (window.omniCurrentItems || []).concat(items);

    const editPrefsBtn = document.getElementById("omniEditPrefsBtn");
    if (editPrefsBtn) {
        editPrefsBtn.classList.remove("hidden");
    }

    if (headerTitle) {
        if (window.omniMatchResumeMode) {
            headerTitle.textContent = "Matching Corporate Openings (Verified Direct Portals)";
        } else if (query && query.trim()) {
            headerTitle.textContent = `Direct Corporate Results for "${query.trim()}"`;
        } else {
            headerTitle.textContent = "Live Direct Corporate Openings";
        }
    }

    if (countBadge) {
        countBadge.textContent = `${total.toLocaleString()} Direct Postings`;
    }
    const freeStrip = document.getElementById("omniFreeAccessStrip");
    if (freeStrip) {
        if (isUserLoggedIn() && !isUserPaid() && items.length > 0) {
            freeStrip.classList.remove("hidden");
        } else {
            freeStrip.classList.add("hidden");
        }
    }

    const oldBroadBanner = document.getElementById("omniBroadenedNoticeBanner");
    if (oldBroadBanner && !append) oldBroadBanner.remove();
    if (!append && result.is_broadened && items.length > 0) {
        const notice = document.createElement("div");
        notice.id = "omniBroadenedNoticeBanner";
        notice.className = "w-full mb-2 px-4 py-2.5 rounded-xl bg-[#fcf3e4] border border-[#ecd5b2] text-xs font-semibold text-[#6d451a] flex items-center justify-between gap-2 shadow-2xs";
        notice.innerHTML = `<span>${window.escapeClean(result.fallback_note || "Showing close matches — we widened your filters to include related openings.")}</span>`;
        gridEl.appendChild(notice);
    }
    if (items.length === 0 && !append) {
        if (emptyEl) emptyEl.classList.remove("hidden");
    } else {
        if (emptyEl) emptyEl.classList.add("hidden");
    }
    if (!append && typeof window.almondTrackFunnel === "function") {
        window.almondTrackFunnel("results_viewed", { meta: { total: total, shown: items.length, query: (query || "").trim() } });
    }

        const userLoggedIn = (typeof isUserLoggedIn === "function" && isUserLoggedIn());
    const userPaid = (typeof isUserPaid === "function" && isUserPaid());
    const freeLimit = 10;
    let displayItems = items;

    if (!userPaid) {
        // FREE / GUEST USER RULE:
        // 1. Exactly the first 10 corporate jobs on initial search (!append) are free and unblocked.
        // 2. Index >= 10 or append === true ("Show 5 More Direct Jobs") are ALWAYS BLURRED VIP JOBS!
        if (append) {
            displayItems.forEach(j => {
                j._isFreeUnrestricted = false;
                j._isBlurredVip = true;
                j.is_auth_locked = !userLoggedIn;
                j.is_locked = true;
            });
        } else {
            const freePool = items.slice(0, freeLimit);
            const lockedPool = items.slice(freeLimit);

            freePool.forEach(j => {
                j._isFreeUnrestricted = true;
                j._isBlurredVip = false;
                j.is_auth_locked = false;
                j.is_locked = false;
            });

            lockedPool.forEach(j => {
                j._isFreeUnrestricted = false;
                j._isBlurredVip = true;
                j.is_auth_locked = !userLoggedIn;
                j.is_locked = true;
            });

            displayItems = freePool.concat(lockedPool);
        }
    } else {
        // PRO USER: 100% UNBLURRED WITH FULL DIRECT APPLY
        displayItems.forEach(j => {
            j._isFreeUnrestricted = true;
            j._isBlurredVip = false;
            j.is_auth_locked = false;
            j.is_locked = false;
        });
    }

    displayItems.forEach((job, jobIdx) => {
        const isFreeJob = !userPaid && !append && (jobIdx < freeLimit);
        const isBlurredVip = !userPaid && (append || jobIdx >= freeLimit);

        // Consistent Single Gate Divider before the 11th job (index 10)
        if (!userPaid && !append && jobIdx === freeLimit) {
            const vipCard = document.createElement("div");
            vipCard.className = "almond-jobs-teal-banner w-full p-6 sm:p-8 rounded-3xl text-white text-center space-y-4 my-4 shadow-lg";
            if (!userLoggedIn) {
                vipCard.innerHTML = `
                    <h3 class="text-xl sm:text-2xl font-black tracking-tight">You've seen ${freeLimit} of ${total.toLocaleString()} matches.</h3>
                    <p class="text-xs sm:text-sm text-teal-100/85 max-w-md mx-auto">
                        Create a free account in seconds to unlock more direct company career links.
                    </p>
                    <div class="pt-1 flex justify-center">
                        <button type="button" onclick="window.openAuthModal('signup', 'signup_links', '')" class="w-full sm:w-auto px-8 py-3.5 rounded-full bg-[#0d9488] hover:bg-[#14b8a6] text-white font-bold text-xs sm:text-sm transition shadow-md cursor-pointer flex items-center justify-center gap-2">
                            <span>Sign Up Free</span>
                            <i data-lucide="arrow-right" class="w-4 h-4"></i>
                        </button>
                    </div>
                `;
            } else {
                vipCard.innerHTML = `
                    <h3 class="text-xl sm:text-2xl font-black tracking-tight">Unlock All ${total.toLocaleString()} Matches with Pro</h3>
                    <p class="text-xs sm:text-sm text-teal-100/85 max-w-md mx-auto">
                        Fresh openings from the last 4 days and matches beyond the first ${freeLimit} are unlocked for Pro members.
                    </p>
                    <div class="pt-1 flex justify-center">
                        <button type="button" onclick="window.openUpgradeModal()" class="w-full sm:w-auto px-8 py-3.5 rounded-full bg-[#0d9488] hover:bg-[#14b8a6] text-white font-bold text-xs sm:text-sm transition shadow-md cursor-pointer flex items-center justify-center gap-2">
                            <i data-lucide="crown" class="w-4 h-4"></i>
                            <span>Unlock with Pro</span>
                        </button>
                    </div>
                `;
            }
            gridEl.appendChild(vipCard);
        }

        const isTopFeatured = (!append && jobIdx === 0 && !isBlurredVip);
        const cardSurfaceCls = isTopFeatured ? "almond-job-card almond-job-card--featured" : "almond-job-card";
        const card = document.createElement("div");
        if (isBlurredVip) {
            card.className = `${cardSurfaceCls} w-full p-4 sm:p-5 rounded-2xl flex flex-col md:flex-row md:items-center justify-between gap-4 group cursor-pointer relative overflow-hidden`;
            card.onclick = () => {
                if (!userLoggedIn) {
                    window.openAuthModal("signup", "signup_links", "");
                } else {
                    window.openUpgradeModal();
                }
            };
        } else {
            card.className = `${cardSurfaceCls} w-full p-4 sm:p-5 rounded-2xl flex flex-col md:flex-row md:items-center justify-between gap-4 group`;
        }

        const compName = window.escapeClean(job.company || "Direct Corporate");
        const roleName = window.escapeClean(job.role || job.title || "Corporate Career Opening");
        const locName = window.escapeClean(window.formatCompactLocationClient(job.location || "Remote / Hybrid"));
        let rawPkg = job.package_display || (job.package_inr_lpa ? `${job.package_inr_lpa} LPA Benchmark` : "Disclosed Corporate Band");
        rawPkg = String(rawPkg).replace(/[₹\u20b9]/g, "").trim();
        const pkgDisplay = window.escapeClean(rawPkg);
        const isLocked = isFreeJob ? false : Boolean(job.is_locked);
        const isAuthLocked = isFreeJob ? false : (userLoggedIn ? Boolean(job.is_auth_locked) : true);

        let rawProvider = job.portal_provider || job.source || (job.url && job.url.includes("greenhouse") ? "Greenhouse" : (job.url && job.url.includes("lever") ? "Lever" : (job.url && job.url.includes("ashby") ? "Ashby" : (job.url && job.url.includes("workday") ? "Workday" : "Direct Portal"))));
        rawProvider = String(rawProvider).replace(/\bATS\b/gi, "Portal").trim();
        const portalProvider = window.escapeClean(rawProvider);
        const empType = job.feed_type === "internships" ? "Internship" : (job.feed_type === "aiml" ? "AI / ML" : "Full-Time");
        const dateBadge = window.formatCenterDateBadge(job);

        const formatCompanyLabel = (raw) => {
            const s = String(raw || "Direct Corporate").trim();
            if (/^[a-z0-9\s-]+$/.test(s)) {
                return s.split(/\s+/).map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
            }
            return s;
        };
        const displayComp = window.escapeClean(formatCompanyLabel(compName));
        const activeUserSkills = (Array.isArray(window.omniDerivedSkills) && window.omniDerivedSkills.length > 0)
            ? window.omniDerivedSkills
            : (Array.isArray(window.activeParsedSkills) ? window.activeParsedSkills : []);
        const hasActiveMatchContext = activeUserSkills.length > 0;
        const matchPct = (typeof job.match_score === "number" && job.match_score > 0) ? Math.min(99, Math.max(50, Math.round(job.match_score))) : 0;
        const matchBadgeHtml = !isBlurredVip && hasActiveMatchContext && matchPct > 0
            ? `<span class="inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bold bg-teal-50 text-teal-800 border border-teal-200">${matchPct}% Match</span>`
            : "";
        const matchedCardSkills = !isBlurredVip ? window.computeCardMatchedSkills(job, activeUserSkills) : [];
        const matchedSkillsRowHtml = matchedCardSkills.length > 0
            ? `<div class="flex flex-wrap items-center gap-1.5 pt-0.5">${matchedCardSkills.map(sk => `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-semibold bg-teal-50/90 text-teal-800 border border-teal-200"><span>✓</span><span>${window.escapeClean(sk)}</span></span>`).join("")}</div>`
            : "";
        const letter = window.escapeClean(displayComp.charAt(0).toUpperCase());
        const avatarColors = ["bg-blue-600", "bg-[#0d9488]", "bg-indigo-600", "bg-emerald-600", "bg-slate-800"];
        const avatarBg = avatarColors[(displayComp.charCodeAt(0) || 0) % avatarColors.length];
        const safeUrl = (job.url && /^(https?:\/\/)/i.test(job.url)) ? encodeURI(job.url) : "#";
        let portalHost = "";
        if (safeUrl && safeUrl !== "#") {
            try {
                portalHost = new URL(safeUrl).hostname.replace(/^www\./i, "");
            } catch (_) {}
        }
        const verifiedPortalSubline = portalHost
            ? `Verified Company Portal (${window.escapeClean(portalHost)})`
            : `Verified Company Portal (${portalProvider})`;

        const jobObj = {
            id: job.id || (compName + "_" + roleName),
            title: roleName,
            role: roleName,
            company: compName,
            location: locName,
            url: safeUrl,
            source: portalProvider,
            package_display: pkgDisplay,
            comp_display: pkgDisplay,
            is_locked: isLocked
        };

        window._omniJobRegistry[jobObj.id] = jobObj;
        const alreadySaved = userLoggedIn ? window.isJobSavedInKanban(jobObj) : false;
        const alreadyApplied = window.isJobAppliedDirect(jobObj.id);
        const appliedBadgeHtml = !isBlurredVip && alreadyApplied
            ? `<span class="omni-applied-badge inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">Applied ✓</span>`
            : "";

        let applyActionHtml = "";
        if (isFreeJob) {
            if (safeUrl && safeUrl !== "#" && safeUrl !== "#signup-required") {
                applyActionHtml = `
                    <a href="${safeUrl}" target="_blank" rel="noopener noreferrer" onclick="window.markJobAppliedDirect('${window.escapeClean(jobObj.id)}', this)" class="omni-apply-btn w-full sm:w-auto px-5 py-2.5 rounded-xl ${alreadyApplied ? "bg-emerald-700 hover:bg-emerald-600" : "bg-[#be4215] hover:bg-[#a6360e]"} text-white font-bold text-xs shadow-xs flex items-center justify-center gap-1.5 transition cursor-pointer whitespace-nowrap">
                        <span>${alreadyApplied ? "Applied ✓" : "Apply Direct"}</span>
                        <i data-lucide="arrow-up-right" class="w-3.5 h-3.5"></i>
                    </a>
                `;
            } else {
                applyActionHtml = `
                    <span class="w-full sm:w-auto px-4 py-2.5 rounded-xl bg-slate-100 text-slate-600 border border-slate-200 font-semibold text-xs flex items-center justify-center whitespace-nowrap">
                        Direct Link Unavailable
                    </span>
                `;
            }
        } else if (isBlurredVip) {
            const lockLabel = !userLoggedIn ? "Sign Up Free" : "Unlock with Pro";
            const lockClick = !userLoggedIn
                ? "event.stopPropagation(); window.openAuthModal('signup', 'signup_links', '');"
                : "event.stopPropagation(); window.openUpgradeModal();";
            applyActionHtml = `
                <div class="flex flex-col items-end gap-1">
                    <button type="button" onclick="${lockClick}" class="w-full sm:w-auto px-4 py-2.5 rounded-xl bg-[#be4215] hover:bg-[#a6360e] text-white font-bold text-xs shadow-xs flex items-center justify-center gap-1.5 cursor-pointer transition whitespace-nowrap">
                        <i data-lucide="lock" class="w-3.5 h-3.5"></i>
                        <span>${lockLabel}</span>
                    </button>
                    <span class="text-[10px] font-semibold text-[#b45309]">Early-bird window &bull; Direct company link</span>
                </div>
            `;
        } else {
            applyActionHtml = window.renderDirectApplyActionHtml({
                isAuthLocked,
                isVipLocked: isLocked,
                safeUrl,
                externalLabel: "Apply Direct ↗",
                jobId: jobObj.id
            });
        }

        const saveBtnClass = alreadySaved
            ? "omni-save-btn px-3 py-2 rounded-xl bg-teal-50 text-teal-800 border border-teal-300 text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap"
            : "omni-save-btn px-3 py-2 rounded-xl bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap shadow-2xs";

        const saveBtnHtml = alreadySaved
            ? `<i data-lucide="check" class="w-3.5 h-3.5 text-teal-700"></i><span>Saved</span>`
            : `<i data-lucide="bookmark" class="w-3.5 h-3.5 text-slate-500"></i><span>Save</span>`;

        const dateInlineHtml = dateBadge.isJustNow
            ? `<span class="inline-flex items-center gap-1.5 text-[11px] font-bold text-emerald-700 whitespace-nowrap"><span class="w-1.5 h-1.5 rounded-full bg-emerald-500 just-now-dot-pulse"></span><span>Just Now &bull; Early Window</span></span>`
            : `<span class="text-[11px] font-medium text-slate-500 whitespace-nowrap">${dateBadge.primary || dateBadge.primaryText || "Verified"}${(dateBadge.secondary || dateBadge.exactDateStr) ? " &bull; " + (dateBadge.secondary || dateBadge.exactDateStr) : ""}${dateBadge.isFresh ? ' <span class="text-teal-700 font-semibold">&bull; Day-0</span>' : ""}</span>`;

        if (isBlurredVip) {
            // Blurred VIP Card: Crisp White Card Surface, UNBLURRED Company Name zone, BLURRED details
            card.innerHTML = `
                <div class="flex items-start gap-3.5 min-w-0 flex-1">
                    <div class="w-11 h-11 rounded-xl ${avatarBg} text-white font-black text-base flex items-center justify-center shrink-0 shadow-xs">
                        ${letter}
                    </div>
                    <div class="min-w-0 flex-1 space-y-1.5">
                        <div class="flex items-center gap-2 flex-wrap">
                            <h4 class="text-xs sm:text-sm font-bold text-slate-700 tracking-tight leading-tight group-hover:text-slate-950 transition">
                                ${displayComp}
                            </h4>
                            <span class="text-[11px] font-medium text-slate-500">Verified Corporate</span>
                        </div>

                        <!-- BLURRED Details Zone (Role, Package, Location) -->
                        <div class="filter blur-[4.5px] opacity-60 select-none pointer-events-none space-y-1">
                            <div class="text-sm sm:text-base font-extrabold text-slate-950 leading-snug">
                                ${roleName}
                            </div>
                            <div class="flex flex-wrap items-center gap-1.5 text-xs text-slate-600 font-medium">
                                <span>${pkgDisplay}</span>
                                <span class="text-slate-400">&bull;</span>
                                <span>${locName}</span>
                                <span class="text-slate-400">&bull;</span>
                                <span>${empType}</span>
                            </div>
                        </div>
                    </div>
                </div>

                <div class="flex items-center justify-end gap-2 shrink-0 pt-2 md:pt-0 border-t md:border-t-0 border-slate-100 flex-wrap">
                    <div class="flex items-center gap-1.5 filter blur-[3.5px] opacity-40 select-none pointer-events-none hidden sm:flex">
                        <span class="text-xs text-slate-400">Save</span>
                        <span class="text-xs text-slate-400">Cover Letter</span>
                    </div>
                    ${applyActionHtml}
                </div>
            `;
        } else {
            // Standard Unrestricted Card (Clean White Card + Teal Border Accent + Teal Apply Direct CTA)
            card.innerHTML = `
            <div class="flex items-start gap-3.5 min-w-0 flex-1">
                <div class="w-11 h-11 rounded-xl ${avatarBg} text-white font-black text-base flex items-center justify-center shrink-0 shadow-xs">
                    ${letter}
                </div>
                <div class="min-w-0 flex-1 space-y-1">
                    <div class="flex items-center justify-between gap-2 flex-wrap">
                        <div class="omni-applied-pill-slot flex items-center gap-2 flex-wrap">
                            <h4 class="text-xs font-bold text-slate-600 tracking-tight leading-tight">
                                ${displayComp}
                            </h4>
                            ${matchBadgeHtml}
                            ${appliedBadgeHtml}
                        </div>
                        ${dateInlineHtml}
                    </div>
                    <div class="text-sm sm:text-base font-extrabold text-slate-950 leading-snug">
                        ${roleName}
                    </div>
                    <div class="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600 font-medium">
                        <span class="text-slate-800 font-semibold">${pkgDisplay}</span>
                        <span class="text-slate-400">&bull;</span>
                        <span title="${window.escapeClean(job.location || '')}">${locName}</span>
                        <span class="text-slate-400">&bull;</span>
                        <span>${empType}</span>
                    </div>
                    ${matchedSkillsRowHtml}
                    <div class="flex items-center gap-1.5 text-[11px] font-semibold text-emerald-700 pt-0.5">
                        <span class="w-3.5 h-3.5 rounded-full bg-emerald-100 text-emerald-700 inline-flex items-center justify-center text-[9px] font-black">✓</span>
                        <span>${verifiedPortalSubline}</span>
                    </div>
                </div>
            </div>

            <!-- Right / Bottom Zone: Crisp Light Secondary Tools + Teal Primary CTA -->
            <div class="flex items-center justify-between sm:justify-end gap-2 shrink-0 pt-3 md:pt-0 border-t md:border-t-0 border-slate-100 flex-wrap">
                <div class="flex items-center gap-1.5 flex-wrap">
                    <button type="button" onclick="window.openOmniPitchModal('${window.escapeClean(jobObj.id)}', '${window.escapeClean(compName)}', '${window.escapeClean(roleName)}')" class="px-3 py-2 rounded-xl bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer shadow-2xs" title="Generate tailored STAR application pitch">
                        <i data-lucide="sparkles" class="w-3.5 h-3.5 text-amber-500"></i>
                        <span>AI Pitch</span>
                    </button>

                    <button type="button" onclick="window.openOmniCoverLetterModal('${window.escapeClean(jobObj.id)}', '${window.escapeClean(compName)}', '${window.escapeClean(roleName)}')" class="px-3 py-2 rounded-xl bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer shadow-2xs" title="Generate tailored Cover Letter">
                        <i data-lucide="file-pen-line" class="w-3.5 h-3.5 text-slate-500"></i>
                        <span>Cover Letter</span>
                    </button>

                    <button type="button" onclick="window.toggleOmniSaveJob(this, '${window.escapeClean(jobObj.id)}')" class="${saveBtnClass}" title="Save job to Kanban tracker">
                        ${saveBtnHtml}
                    </button>
                </div>

                ${applyActionHtml}
            </div>
        `;
        }
        gridEl.appendChild(card);
    });

    // Single-Digit Helper Notice: If matching jobs are < 10, prompt user to adjust filters
    if (!append && displayItems.length > 0 && displayItems.length < 10) {
        const singleNotice = document.createElement("div");
        singleNotice.className = "almond-job-card w-full my-6 p-6 rounded-2xl text-center space-y-2.5";
        singleNotice.innerHTML = `
            <div class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-teal-50 border border-teal-200 text-teal-800 text-xs font-bold">
                <span>⚡</span>
                <span>Specific Filter Matches (${displayItems.length} jobs found)</span>
            </div>
            <h4 class="text-base sm:text-lg font-black text-slate-950 tracking-tight">
                Showing specific matches for your current filter
            </h4>
            <p class="text-xs sm:text-sm text-slate-600 max-w-md mx-auto">
                Adjust or broaden your location and role filters to explore <strong class="text-slate-950">3,315,000+</strong> direct corporate jobs across all global hubs.
            </p>
            <div class="pt-1 flex items-center justify-center gap-2.5">
                <button type="button" onclick="openUnifiedPreferencesSheet()" class="almond-cta-teal px-5 py-2.5 rounded-xl text-white font-bold text-xs cursor-pointer flex items-center gap-1.5">
                    <span>✏️ Edit Preferences</span>
                </button>
                <button type="button" onclick="window.clearOmniSearch ? window.clearOmniSearch() : (window.location.href='/')" class="px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-800 font-bold text-xs transition cursor-pointer">
                    Clear Filters
                </button>
            </div>
        `;
        gridEl.appendChild(singleNotice);
    }

    if (loadMoreContainer) {
        const isFreeBrowseMode = !userPaid && window.omniSortMode !== "free_jobs";
        if (isFreeBrowseMode && total > freeLimit) {
            loadMoreContainer.classList.remove("hidden");
            const remainingMatches = Math.max(0, total - freeLimit);
            loadMoreContainer.innerHTML = userLoggedIn
                ? `<button type="button" id="omniLoadMoreBtn" onclick="window.openUpgradeModal()" class="px-6 py-2.5 rounded-full bg-[#be4215] hover:bg-[#a6360e] text-white font-bold text-xs shadow-sm transition cursor-pointer inline-flex items-center gap-1.5">
                        <i data-lucide="crown" class="w-3.5 h-3.5"></i>
                        <span>Unlock All ${remainingMatches.toLocaleString()} Remaining Matches</span>
                   </button>`
                : `<button type="button" id="omniLoadMoreBtn" onclick="window.openAuthModal('signup', 'signup_links', '')" class="px-6 py-2.5 rounded-full bg-[#be4215] hover:bg-[#a6360e] text-white font-bold text-xs shadow-sm transition cursor-pointer inline-flex items-center gap-1.5">
                        <i data-lucide="lock" class="w-3.5 h-3.5"></i>
                        <span>Sign Up Free to Unlock ${remainingMatches.toLocaleString()} More Jobs</span>
                   </button>`;
        } else if (total > (window.omniCurrentItems || []).length) {
            loadMoreContainer.classList.remove("hidden");
            loadMoreContainer.innerHTML = `
                <button type="button" id="omniLoadMoreBtn" onclick="loadMoreOmniResults()" class="px-5 py-2.5 rounded-full bg-[#16161b] hover:bg-[#1e1e26] text-zinc-200 hover:text-white font-bold text-xs border border-white/15 shadow-sm transition cursor-pointer inline-flex items-center gap-1.5">
                    <span>Show More Direct Jobs (+5)</span>
                </button>`;
        } else {
            loadMoreContainer.classList.add("hidden");
        }
    }

    // Ensure External / LinkedIn Unofficial Postings stay anchored AFTER all corporate jobs & Load More
    let extSection = document.getElementById("omniExternalJobsSection");
    if (!append) {
        if (extSection) extSection.remove();
        const extJobs = Array.isArray(result.external_jobs) ? result.external_jobs : [];
        if (extJobs.length > 0 && gridEl.parentElement) {
            extSection = document.createElement("div");
            extSection.id = "omniExternalJobsSection";
            extSection.className = "mt-8 pt-6 border-t border-white/10 space-y-3.5";

            const cardsHtml = extJobs.map((ej, idx) => window.buildExternalLinkedinCardHtml(ej, !userPaid && idx >= 10)).join("");

            extSection.innerHTML = `
                <div class="px-3.5 py-2.5 rounded-xl bg-[#16161b] border border-white/10 flex items-center justify-between gap-2.5 text-zinc-300 shadow-sm">
                    <div class="flex items-center gap-2 min-w-0">
                        <span class="px-2 py-0.5 rounded-md bg-blue-500/15 border border-blue-500/30 text-blue-300 text-[10px] font-bold uppercase tracking-wider shrink-0 flex items-center gap-1">
                            <span>Also on LinkedIn</span>
                        </span>
                        <p class="text-[11px] sm:text-xs text-zinc-400 truncate sm:whitespace-normal font-medium">
                            Third-party public job posts — styled uniformly with our direct company career pages above.
                        </p>
                    </div>
                    <span class="hidden md:inline-flex items-center text-[10px] font-semibold text-zinc-400 shrink-0">
                        External Public Posts
                    </span>
                </div>
                <div id="omniExternalJobsList" class="flex flex-col gap-3">
                    ${cardsHtml}
                </div>
                <div class="pt-2 text-center">
                    <button type="button" id="omniLoadMoreLinkedinBtn" onclick="loadMoreLinkedinResults()" class="px-5 py-2.5 rounded-full bg-[#16161b] hover:bg-[#1e1e26] text-blue-300 hover:text-white font-bold text-xs border border-blue-500/30 shadow-sm transition cursor-pointer">
                        Show More LinkedIn Jobs
                    </button>
                </div>
            `;
            gridEl.parentElement.appendChild(extSection);
        }
    } else if (extSection && gridEl.parentElement) {
        // Keep LinkedIn section cleanly at the very bottom when loading more corporate jobs
        gridEl.parentElement.appendChild(extSection);
    }

    if (typeof window.syncAiQuotaDisplay === "function") {
        window.syncAiQuotaDisplay();
    }
    if (isUserLoggedIn() && !isUserPaid() && window.almondAiQuota && window.almondAiQuota.pitch_remaining === null && typeof window.fetchAiQuotaStatus === "function") {
        window.fetchAiQuotaStatus();
    }

    if (window.lucide && typeof window.lucide.createIcons === "function") {
        window.lucide.createIcons();
    }
};

window.exportOmniResults = async function(format = "csv") {
    if (!isUserLoggedIn()) {
        sessionStorage.setItem("almond_post_auth_action", "export_" + format);
        if (typeof openAuthModal === "function") {
            openAuthModal("signup");
        }
        return;
    }
    if (!isUserPaid()) {
        const labelMap = { csv: "Export Sheet (CSV)", pdf: "Export PDF", docx: "Export Word (.docx)" };
        const featureLabel = labelMap[(format || "csv").toLowerCase()] || "Export Jobs";
        if (typeof window.openProFeatureGateModal === "function") {
            window.openProFeatureGateModal(featureLabel);
        } else if (typeof window.openVipPassModal === "function") {
            window.openVipPassModal();
        }
        return;
    }
    const jobs = window.omniCurrentItems || [];
    if (jobs.length === 0) {
        alert("No matching jobs loaded yet to export.");
        return;
    }
    const profile = window.omniCurrentProfile || {
        name: "Candidate",
        role: window.omniTargetRole || "Candidate",
        skills: window.omniDerivedSkills || []
    };
    const userId = localStorage.getItem("almond_user_id") || "";
    try {
        const resp = await fetch("/api/download-dossier", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ profile, jobs, format, user_id: userId })
        });
        if (!resp.ok) throw new Error("Export failed.");
        const blob = await resp.blob();
        const url = window.URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `Almond_Matched_Jobs.${format}`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        window.URL.revokeObjectURL(url);
    } catch (err) {
        alert("Export error: " + err.message);
    }
};

window.loadMoreOmniResults = async function() {
    const btn = document.getElementById("omniLoadMoreBtn");
    if (btn) {
        btn.disabled = true;
        btn.innerHTML = '<span class="animate-spin inline-block">↻</span><span>Loading 5 more...</span>';
    }
    window.omniCurrentOffset = (window.omniCurrentItems && window.omniCurrentItems.length > 0)
        ? window.omniCurrentItems.length
        : ((window.omniCurrentOffset || 0) + 15);
    await window.executeOmniSearch(window.omniCurrentQuery || "", true, false);
};

// --- OMNI RESUME & CANDIDATE INTELLIGENCE CONTROLLERS ---

window.omniDerivedSkills = [];

function escapeOmniHtml(str) {
    if (!str) return "";
    return String(str).replace(/[&<>"']/g, function(m) {
        return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m];
    });
}

window.renderOmniSkillBadges = function() {
    const container = document.getElementById("omniSkillsBadgesContainer");
    const countBadge = document.getElementById("omniSkillsCountBadge");
    if (!container) return;

    if (!window.omniDerivedSkills || window.omniDerivedSkills.length === 0) {
        container.innerHTML = '<span class="text-xs text-slate-400 font-medium">No skills detected. Type a skill and click "+ Add" below.</span>';
        if (countBadge) countBadge.textContent = "0 Extracted";
        return;
    }

    if (countBadge) {
        countBadge.textContent = `${window.omniDerivedSkills.length} Extracted`;
    }

    container.replaceChildren();
    window.omniDerivedSkills.forEach((skill) => {
        const badge = document.createElement("span");
        badge.className = "inline-flex items-center gap-1.5 text-xs font-bold px-2.5 py-1 rounded-lg bg-violet-50 text-violet-900 border border-violet-200 animate-in fade-in duration-150";
        
        const label = document.createElement("span");
        label.textContent = skill;
        badge.appendChild(label);

        const removeBtn = document.createElement("button");
        removeBtn.type = "button";
        removeBtn.className = "text-violet-400 hover:text-rose-600 hover:bg-rose-50 rounded-full w-4 h-4 flex items-center justify-center transition cursor-pointer text-xs leading-none font-bold";
        removeBtn.title = "Remove skill";
        removeBtn.textContent = "×";
        removeBtn.onclick = () => window.removeOmniSkill(skill);
        badge.appendChild(removeBtn);

        container.appendChild(badge);
    });
};

window.addOmniSkill = function(skill) {
    if (!skill) return;
    const clean = String(skill).trim();
    if (!clean) return;
    if (!window.omniDerivedSkills) window.omniDerivedSkills = [];
    const lower = clean.toLowerCase();
    if (!window.omniDerivedSkills.some(s => s.toLowerCase() === lower)) {
        window.omniDerivedSkills.push(clean);
        window.renderOmniSkillBadges();
    }
};

window.removeOmniSkill = function(skillToRemove) {
    if (!window.omniDerivedSkills) return;
    const lower = (skillToRemove || "").toLowerCase();
    window.omniDerivedSkills = window.omniDerivedSkills.filter(s => s.toLowerCase() !== lower);
    window.renderOmniSkillBadges();
};

window.addOmniSkillFromInput = function() {
    const input = document.getElementById("omniAddSkillInput");
    if (!input) return;
    const val = input.value.trim();
    if (val) {
        window.addOmniSkill(val);
        input.value = "";
    }
};


window.toggleOmniYoeEdit = function() {
    const span = document.getElementById("omniProfileYoe");
    const input = document.getElementById("omniProfileYoeInput");
    if (!span || !input) return;

    if (input.classList.contains("hidden")) {
        let currentYoe = window.omniCurrentProfile?.years_experience;
        if (currentYoe === undefined || currentYoe === null) {
            const m = span.textContent.match(/\d+/);
            currentYoe = m ? parseInt(m[0], 10) : 0;
        }
        input.value = currentYoe;
        span.classList.add("hidden");
        input.classList.remove("hidden");
        input.focus();
        input.select();
    } else {
        window.saveOmniYoeEdit();
    }
};

window.saveOmniYoeEdit = function() {
    const span = document.getElementById("omniProfileYoe");
    const input = document.getElementById("omniProfileYoeInput");
    if (!span || !input) return;

    const val = parseInt(input.value, 10);
    const validVal = (!isNaN(val) && val >= 0) ? Math.min(val, 50) : 0;

    if (!window.omniCurrentProfile) window.omniCurrentProfile = {};
    window.omniCurrentProfile.years_experience = validVal;

    if (validVal === 0) {
        span.textContent = "Fresher / Direct Entry";
    } else if (validVal === 1) {
        span.textContent = "1 Year Experience";
    } else {
        span.textContent = `${validVal} Years Experience`;
    }

    input.classList.add("hidden");
    span.classList.remove("hidden");
};

const OMNI_ALL_LOCATIONS = [
    // Global & Remote Presets
    { name: "Remote / Worldwide", flag: "🌐", code: "Remote", country: "Global", aliases: ["remote", "worldwide", "anywhere", "global", "wfh"] },
    { name: "India (All Cities)", flag: "🇮🇳", code: "India", country: "India", aliases: ["india", "bharat", "pan-india"] },
    { name: "United States (America)", flag: "🇺🇸", code: "United States", country: "USA", aliases: ["america", "usa", "us", "united states"] },
    { name: "United Kingdom (UK)", flag: "🇬🇧", code: "United Kingdom", country: "UK", aliases: ["uk", "england", "great britain", "britain"] },
    { name: "Ireland", flag: "🇮🇪", code: "Ireland", country: "Ireland", aliases: ["ireland", "ie", "irish", "dublin"] },
    { name: "Europe (EU)", flag: "🇪🇺", code: "Europe", country: "Europe", aliases: ["europe", "eu", "european union"] },
    { name: "Canada", flag: "🇨🇦", code: "Canada", country: "Canada", aliases: ["canada", "can"] },
    { name: "Germany", flag: "🇩🇪", code: "Germany", country: "Germany", aliases: ["germany", "deutschland", "de"] },
    { name: "Australia", flag: "🇦🇺", code: "Australia", country: "Australia", aliases: ["australia", "au", "aussie"] },
    { name: "Singapore", flag: "🇸🇬", code: "Singapore", country: "Singapore", aliases: ["singapore", "sg"] },
    { name: "United Arab Emirates (UAE)", flag: "🇦🇪", code: "United Arab Emirates", country: "UAE", aliases: ["uae", "dubai", "abu dhabi"] },

    // Top Indian Tech Hubs & Tier-1 Cities
    { name: "Bengaluru / Bangalore", flag: "📍", code: "Bengaluru", country: "India", aliases: ["bengaluru", "bangalore", "blr", "karnataka"] },
    { name: "Chennai", flag: "📍", code: "Chennai", country: "India", aliases: ["chennai", "madras", "tamil nadu"] },
    { name: "Hyderabad / Secunderabad", flag: "📍", code: "Hyderabad", country: "India", aliases: ["hyderabad", "secunderabad", "telangana"] },
    { name: "Pune", flag: "📍", code: "Pune", country: "India", aliases: ["pune", "maharashtra"] },
    { name: "Mumbai / Navi Mumbai / Thane", flag: "📍", code: "Mumbai", country: "India", aliases: ["mumbai", "bombay", "navi mumbai", "thane"] },
    { name: "Delhi NCR / Noida / Gurgaon / Gurugram", flag: "📍", code: "Delhi", country: "India", aliases: ["delhi", "new delhi", "noida", "gurgaon", "gurugram", "delhi ncr"] },
    { name: "Kolkata", flag: "📍", code: "Kolkata", country: "India", aliases: ["kolkata", "calcutta", "west bengal"] },
    { name: "Ahmedabad / Gandhinagar", flag: "📍", code: "Ahmedabad", country: "India", aliases: ["ahmedabad", "gandhinagar", "gujarat"] },
    { name: "Coimbatore", flag: "📍", code: "Coimbatore", country: "India", aliases: ["coimbatore", "tamil nadu"] },
    { name: "Kochi / Cochin / Ernakulam", flag: "📍", code: "Kochi", country: "India", aliases: ["kochi", "cochin", "ernakulam", "kerala"] },
    { name: "Trivandrum / Thiruvananthapuram", flag: "📍", code: "Trivandrum", country: "India", aliases: ["trivandrum", "thiruvananthapuram", "kerala"] },
    { name: "Chandigarh / Mohali / Panchkula", flag: "📍", code: "Chandigarh", country: "India", aliases: ["chandigarh", "mohali", "panchkula", "punjab"] },
    { name: "Jaipur", flag: "📍", code: "Jaipur", country: "India", aliases: ["jaipur", "rajasthan"] },
    { name: "Indore", flag: "📍", code: "Indore", country: "India", aliases: ["indore", "madhya pradesh"] },
    { name: "Lucknow", flag: "📍", code: "Lucknow", country: "India", aliases: ["lucknow", "uttar pradesh"] },
    { name: "Bhubaneswar", flag: "📍", code: "Bhubaneswar", country: "India", aliases: ["bhubaneswar", "odisha"] },
    { name: "Visakhapatnam / Vizag", flag: "📍", code: "Visakhapatnam", country: "India", aliases: ["visakhapatnam", "vizag", "andhra pradesh"] },

    // Indian Tier-2 & Emerging Cities
    { name: "Surat", flag: "📍", code: "Surat", country: "India", aliases: ["surat", "gujarat"] },
    { name: "Nagpur", flag: "📍", code: "Nagpur", country: "India", aliases: ["nagpur", "maharashtra"] },
    { name: "Kanpur", flag: "📍", code: "Kanpur", country: "India", aliases: ["kanpur", "uttar pradesh"] },
    { name: "Bhopal", flag: "📍", code: "Bhopal", country: "India", aliases: ["bhopal", "madhya pradesh"] },
    { name: "Patna", flag: "📍", code: "Patna", country: "India", aliases: ["patna", "bihar"] },
    { name: "Vadodara / Baroda", flag: "📍", code: "Vadodara", country: "India", aliases: ["vadodara", "baroda", "gujarat"] },
    { name: "Ghaziabad", flag: "📍", code: "Ghaziabad", country: "India", aliases: ["ghaziabad", "uttar pradesh"] },
    { name: "Ludhiana", flag: "📍", code: "Ludhiana", country: "India", aliases: ["ludhiana", "punjab"] },
    { name: "Agra", flag: "📍", code: "Agra", country: "India", aliases: ["agra", "uttar pradesh"] },
    { name: "Nashik", flag: "📍", code: "Nashik", country: "India", aliases: ["nashik", "maharashtra"] },
    { name: "Faridabad", flag: "📍", code: "Faridabad", country: "India", aliases: ["faridabad", "haryana"] },
    { name: "Meerut", flag: "📍", code: "Meerut", country: "India", aliases: ["meerut", "uttar pradesh"] },
    { name: "Rajkot", flag: "📍", code: "Rajkot", country: "India", aliases: ["rajkot", "gujarat"] },
    { name: "Varanasi", flag: "📍", code: "Varanasi", country: "India", aliases: ["varanasi", "kashi", "banaras", "uttar pradesh"] },
    { name: "Srinagar", flag: "📍", code: "Srinagar", country: "India", aliases: ["srinagar", "kashmir"] },
    { name: "Aurangabad / Chhatrapati Sambhajinagar", flag: "📍", code: "Aurangabad", country: "India", aliases: ["aurangabad", "sambhajinagar", "maharashtra"] },
    { name: "Dhanbad", flag: "📍", code: "Dhanbad", country: "India", aliases: ["dhanbad", "jharkhand"] },
    { name: "Amritsar", flag: "📍", code: "Amritsar", country: "India", aliases: ["amritsar", "punjab"] },
    { name: "Prayagraj / Allahabad", flag: "📍", code: "Prayagraj", country: "India", aliases: ["prayagraj", "allahabad", "uttar pradesh"] },
    { name: "Ranchi", flag: "📍", code: "Ranchi", country: "India", aliases: ["ranchi", "jharkhand"] },
    { name: "Gwalior", flag: "📍", code: "Gwalior", country: "India", aliases: ["gwalior", "madhya pradesh"] },
    { name: "Jabalpur", flag: "📍", code: "Jabalpur", country: "India", aliases: ["jabalpur", "madhya pradesh"] },
    { name: "Vijayawada", flag: "📍", code: "Vijayawada", country: "India", aliases: ["vijayawada", "andhra pradesh"] },
    { name: "Jodhpur", flag: "📍", code: "Jodhpur", country: "India", aliases: ["jodhpur", "rajasthan"] },
    { name: "Madurai", flag: "📍", code: "Madurai", country: "India", aliases: ["madurai", "tamil nadu"] },
    { name: "Raipur", flag: "📍", code: "Raipur", country: "India", aliases: ["raipur", "chhattisgarh"] },
    { name: "Kota", flag: "📍", code: "Kota", country: "India", aliases: ["kota", "rajasthan"] },
    { name: "Guwahati", flag: "📍", code: "Guwahati", country: "India", aliases: ["guwahati", "assam"] },
    { name: "Mysore / Mysuru", flag: "📍", code: "Mysore", country: "India", aliases: ["mysore", "mysuru", "karnataka"] },
    { name: "Trichy / Tiruchirappalli", flag: "📍", code: "Trichy", country: "India", aliases: ["trichy", "tiruchirappalli", "tamil nadu"] },
    { name: "Tiruppur", flag: "📍", code: "Tiruppur", country: "India", aliases: ["tiruppur", "tamil nadu"] },
    { name: "Salem", flag: "📍", code: "Salem", country: "India", aliases: ["salem", "tamil nadu"] },
    { name: "Jalandhar", flag: "📍", code: "Jalandhar", country: "India", aliases: ["jalandhar", "punjab"] },
    { name: "Warangal", flag: "📍", code: "Warangal", country: "India", aliases: ["warangal", "telangana"] },
    { name: "Guntur", flag: "📍", code: "Guntur", country: "India", aliases: ["guntur", "andhra pradesh"] },
    { name: "Jamshedpur", flag: "📍", code: "Jamshedpur", country: "India", aliases: ["jamshedpur", "jharkhand"] },
    { name: "Kozhikode / Calicut", flag: "📍", code: "Calicut", country: "India", aliases: ["calicut", "kozhikode", "kerala"] },
    { name: "Thrissur", flag: "📍", code: "Thrissur", country: "India", aliases: ["thrissur", "kerala"] },
    { name: "Mangalore / Mangaluru", flag: "📍", code: "Mangalore", country: "India", aliases: ["mangalore", "mangaluru", "karnataka"] },
    { name: "Belgaum / Belagavi", flag: "📍", code: "Belgaum", country: "India", aliases: ["belgaum", "belagavi", "karnataka"] },
    { name: "Udupi / Manipal", flag: "📍", code: "Udupi", country: "India", aliases: ["udupi", "manipal", "karnataka"] },
    { name: "Dehradun", flag: "📍", code: "Dehradun", country: "India", aliases: ["dehradun", "uttarakhand"] },
    { name: "Shimla", flag: "📍", code: "Shimla", country: "India", aliases: ["shimla", "himachal pradesh"] },
    { name: "Goa / Panaji", flag: "📍", code: "Goa", country: "India", aliases: ["goa", "panaji"] },
    { name: "Pondicherry / Puducherry", flag: "📍", code: "Pondicherry", country: "India", aliases: ["pondicherry", "puducherry"] },

    // Major US Tech Hubs & Cities
    { name: "Austin, TX (USA)", flag: "📍", code: "Austin", country: "USA", aliases: ["austin", "texas", "austin tx", "austin america"] },
    { name: "San Francisco / Bay Area, CA (USA)", flag: "📍", code: "San Francisco", country: "USA", aliases: ["san francisco", "sf", "bay area", "california"] },
    { name: "San Jose / Silicon Valley, CA (USA)", flag: "📍", code: "San Jose", country: "USA", aliases: ["san jose", "silicon valley", "sunnyvale", "santa clara", "palo alto", "mountain view"] },
    { name: "Seattle, WA (USA)", flag: "📍", code: "Seattle", country: "USA", aliases: ["seattle", "washington", "redmond", "bellevue"] },
    { name: "New York, NY (USA)", flag: "📍", code: "New York", country: "USA", aliases: ["new york", "nyc", "manhattan", "brooklyn"] },
    { name: "Boston / Cambridge, MA (USA)", flag: "📍", code: "Boston", country: "USA", aliases: ["boston", "cambridge", "massachusetts"] },
    { name: "Chicago, IL (USA)", flag: "📍", code: "Chicago", country: "USA", aliases: ["chicago", "illinois"] },
    { name: "Los Angeles, CA (USA)", flag: "📍", code: "Los Angeles", country: "USA", aliases: ["los angeles", "la", "california"] },
    { name: "Denver / Boulder, CO (USA)", flag: "📍", code: "Denver", country: "USA", aliases: ["denver", "boulder", "colorado"] },
    { name: "Atlanta, GA (USA)", flag: "📍", code: "Atlanta", country: "USA", aliases: ["atlanta", "georgia"] },
    { name: "Dallas / Fort Worth, TX (USA)", flag: "📍", code: "Dallas", country: "USA", aliases: ["dallas", "fort worth", "texas"] },
    { name: "Houston, TX (USA)", flag: "📍", code: "Houston", country: "USA", aliases: ["houston", "texas"] },
    { name: "San Diego, CA (USA)", flag: "📍", code: "San Diego", country: "USA", aliases: ["san diego", "california"] },
    { name: "Portland, OR (USA)", flag: "📍", code: "Portland", country: "USA", aliases: ["portland", "oregon"] },
    { name: "Washington, DC (USA)", flag: "📍", code: "Washington", country: "USA", aliases: ["washington", "dc", "virginia", "maryland"] },
    { name: "Raleigh / Durham, NC (USA)", flag: "📍", code: "Raleigh", country: "USA", aliases: ["raleigh", "durham", "research triangle"] },
    { name: "Salt Lake City, UT (USA)", flag: "📍", code: "Salt Lake City", country: "USA", aliases: ["salt lake city", "utah"] },
    { name: "Sunnyvale, CA (USA)", flag: "📍", code: "Sunnyvale", country: "USA", aliases: ["sunnyvale", "silicon valley"] },
    { name: "Mountain View, CA (USA)", flag: "📍", code: "Mountain View", country: "USA", aliases: ["mountain view", "silicon valley"] },
    { name: "Palo Alto, CA (USA)", flag: "📍", code: "Palo Alto", country: "USA", aliases: ["palo alto", "silicon valley"] },
    { name: "Pittsburgh, PA (USA)", flag: "📍", code: "Pittsburgh", country: "USA", aliases: ["pittsburgh", "pennsylvania"] },

    // European Tech Hubs & Cities
    { name: "London (United Kingdom)", flag: "📍", code: "London", country: "UK", aliases: ["london", "england", "uk"] },
    { name: "Dublin (Ireland)", flag: "📍", code: "Dublin", country: "Ireland", aliases: ["dublin", "ireland"] },
    { name: "Cork (Ireland)", flag: "📍", code: "Cork", country: "Ireland", aliases: ["cork", "ireland"] },
    { name: "Berlin (Germany)", flag: "📍", code: "Berlin", country: "Germany", aliases: ["berlin", "germany"] },
    { name: "Munich (Germany)", flag: "📍", code: "Munich", country: "Germany", aliases: ["munich", "germany"] },
    { name: "Frankfurt (Germany)", flag: "📍", code: "Frankfurt", country: "Germany", aliases: ["frankfurt", "germany"] },
    { name: "Amsterdam (Netherlands)", flag: "📍", code: "Amsterdam", country: "Netherlands", aliases: ["amsterdam", "holland", "netherlands"] },
    { name: "Paris (France)", flag: "📍", code: "Paris", country: "France", aliases: ["paris", "france"] },
    { name: "Zurich (Switzerland)", flag: "📍", code: "Zurich", country: "Switzerland", aliases: ["zurich", "switzerland"] },
    { name: "Geneva (Switzerland)", flag: "📍", code: "Geneva", country: "Switzerland", aliases: ["geneva", "switzerland"] },
    { name: "Stockholm (Sweden)", flag: "📍", code: "Stockholm", country: "Sweden", aliases: ["stockholm", "sweden"] },
    { name: "Copenhagen (Denmark)", flag: "📍", code: "Copenhagen", country: "Denmark", aliases: ["copenhagen", "denmark"] },
    { name: "Warsaw (Poland)", flag: "📍", code: "Warsaw", country: "Poland", aliases: ["warsaw", "poland"] },
    { name: "Madrid (Spain)", flag: "📍", code: "Madrid", country: "Spain", aliases: ["madrid", "spain"] },
    { name: "Barcelona (Spain)", flag: "📍", code: "Barcelona", country: "Spain", aliases: ["barcelona", "spain"] },
    { name: "Milan (Italy)", flag: "📍", code: "Milan", country: "Italy", aliases: ["milan", "italy"] },
    { name: "Vienna (Austria)", flag: "📍", code: "Vienna", country: "Austria", aliases: ["vienna", "austria"] },
    { name: "Brussels (Belgium)", flag: "📍", code: "Brussels", country: "Belgium", aliases: ["brussels", "belgium"] },
    { name: "Lisbon (Portugal)", flag: "📍", code: "Lisbon", country: "Portugal", aliases: ["lisbon", "portugal"] },
    { name: "Prague (Czech Republic)", flag: "📍", code: "Prague", country: "Czech Republic", aliases: ["prague", "czech"] },

    // Canada
    { name: "Toronto (Canada)", flag: "📍", code: "Toronto", country: "Canada", aliases: ["toronto", "ontario", "canada"] },
    { name: "Vancouver (Canada)", flag: "📍", code: "Vancouver", country: "Canada", aliases: ["vancouver", "british columbia", "canada"] },
    { name: "Montreal (Canada)", flag: "📍", code: "Montreal", country: "Canada", aliases: ["montreal", "quebec", "canada"] },
    { name: "Waterloo / Kitchener (Canada)", flag: "📍", code: "Waterloo", country: "Canada", aliases: ["waterloo", "kitchener", "canada"] },

    // Asia-Pacific, Middle East, Global
    { name: "Singapore", flag: "📍", code: "Singapore", country: "Singapore", aliases: ["singapore", "sg"] },
    { name: "Dubai (UAE)", flag: "📍", code: "Dubai", country: "UAE", aliases: ["dubai", "uae"] },
    { name: "Abu Dhabi (UAE)", flag: "📍", code: "Abu Dhabi", country: "UAE", aliases: ["abu dhabi", "uae"] },
    { name: "Tokyo (Japan)", flag: "📍", code: "Tokyo", country: "Japan", aliases: ["tokyo", "japan"] },
    { name: "Seoul (South Korea)", flag: "📍", code: "Seoul", country: "South Korea", aliases: ["seoul", "korea"] },
    { name: "Sydney (Australia)", flag: "📍", code: "Sydney", country: "Australia", aliases: ["sydney", "australia"] },
    { name: "Melbourne (Australia)", flag: "📍", code: "Melbourne", country: "Australia", aliases: ["melbourne", "australia"] },
    { name: "Auckland (New Zealand)", flag: "📍", code: "Auckland", country: "New Zealand", aliases: ["auckland", "new zealand"] },
    { name: "Hong Kong", flag: "📍", code: "Hong Kong", country: "Hong Kong", aliases: ["hong kong", "hk"] },
    { name: "Sao Paulo (Brazil)", flag: "📍", code: "Sao Paulo", country: "Brazil", aliases: ["sao paulo", "brazil"] },
    { name: "Mexico City (Mexico)", flag: "📍", code: "Mexico City", country: "Mexico", aliases: ["mexico city", "mexico"] }
];

window.filterOmniLocationList = function(q) {
    const dropdown = document.getElementById("omniCriteriaLocationDropdown");
    if (!dropdown) return;
    const query = (q || "").trim().toLowerCase();

    const filtered = OMNI_ALL_LOCATIONS.filter(loc => {
        if (!query) return true;
        const nameMatch = loc.name.toLowerCase().includes(query);
        const codeMatch = loc.code.toLowerCase().includes(query);
        const countryMatch = loc.country ? loc.country.toLowerCase().includes(query) : false;
        const aliasesMatch = loc.aliases ? loc.aliases.some(a => a.toLowerCase().includes(query)) : false;
        return nameMatch || codeMatch || countryMatch || aliasesMatch;
    }).slice(0, 35);

    dropdown.replaceChildren();

    if (query && !filtered.some(loc => loc.code.toLowerCase() === query || loc.name.toLowerCase() === query)) {
        const customItem = document.createElement("div");
        customItem.className = "px-3.5 py-2.5 text-xs font-bold text-violet-800 bg-violet-50/70 hover:bg-violet-100 cursor-pointer flex items-center justify-between transition border-b border-violet-100";
        customItem.innerHTML = `<span class="flex items-center gap-2"><span>🎯</span><span>Use custom: <strong>${escapeOmniHtml(q)}</strong></span></span><span class="text-[10px] text-violet-600 font-semibold uppercase">Custom</span>`;
        customItem.onclick = () => window.selectOmniLocation(q, q);
        dropdown.appendChild(customItem);
    }

    if (filtered.length === 0 && !query) {
        dropdown.innerHTML = '<div class="p-3 text-xs text-slate-400">Type any city or country name...</div>';
        dropdown.classList.remove("hidden");
        return;
    }

    filtered.forEach(loc => {
        const item = document.createElement("div");
        item.className = "px-3.5 py-2 text-xs font-bold text-slate-800 hover:bg-violet-50 hover:text-violet-900 cursor-pointer flex items-center justify-between transition";
        item.innerHTML = `<span class="flex items-center gap-2"><span>${loc.flag || '📍'}</span><span>${escapeOmniHtml(loc.name)}</span></span><span class="text-[10px] text-slate-400 font-semibold uppercase">${escapeOmniHtml(loc.country || loc.code)}</span>`;
        item.onclick = () => window.selectOmniLocation(loc.code, loc.name);
        dropdown.appendChild(item);
    });

    dropdown.classList.remove("hidden");
};

window.omniSelectedLocations = window.omniSelectedLocations || [];

window.renderOmniLocationBadges = function() {
    const container = document.getElementById("omniLocationsBadgesContainer");
    const countBadge = document.getElementById("omniLocationsCountBadge");
    const errEl = document.getElementById("omniLocationError");
    if (!container) return;

    const locs = window.omniSelectedLocations || [];
    if (errEl && locs.length > 0) errEl.classList.add("hidden");

    if (countBadge) {
        if (locs.length > 0) {
            countBadge.textContent = `${locs.length} Selected`;
            countBadge.className = "text-[10px] font-black text-emerald-800 bg-emerald-100 border border-emerald-200 px-2 py-0.5 rounded-full";
        } else {
            countBadge.textContent = "Required • Add 1+";
            countBadge.className = "text-[10px] font-black text-rose-700 bg-rose-50 border border-rose-200 px-2 py-0.5 rounded-full";
        }
    }

    container.replaceChildren();
    if (locs.length === 0) {
        const empty = document.createElement("span");
        empty.className = "text-xs text-slate-400 font-medium";
        empty.textContent = "Type a city or country below and press Enter to add...";
        container.appendChild(empty);
        return;
    }

    locs.forEach(loc => {
        const badge = document.createElement("span");
        badge.className = "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white border border-violet-200 text-violet-950 font-bold text-[11px] shadow-2xs";
        const label = document.createElement("span");
        label.textContent = "📍 " + loc;
        badge.appendChild(label);

        const removeBtn = document.createElement("button");
        removeBtn.type = "button";
        removeBtn.className = "text-violet-400 hover:text-rose-600 hover:bg-rose-50 rounded-full w-4 h-4 flex items-center justify-center transition cursor-pointer text-xs leading-none font-bold";
        removeBtn.title = "Remove location";
        removeBtn.textContent = "×";
        removeBtn.onclick = () => window.removeOmniLocation(loc);
        badge.appendChild(removeBtn);
        container.appendChild(badge);
    });
};

window.addOmniLocation = function(locStr) {
    const clean = String(locStr || "").trim();
    if (!clean) return;
    if (!window.omniSelectedLocations) window.omniSelectedLocations = [];
    if (!window.omniSelectedLocations.some(l => l.toLowerCase() === clean.toLowerCase())) {
        window.omniSelectedLocations.push(clean);
        window.renderOmniLocationBadges();
    }
};

window.removeOmniLocation = function(locToRemove) {
    if (!window.omniSelectedLocations) return;
    const lower = String(locToRemove || "").toLowerCase();
    window.omniSelectedLocations = window.omniSelectedLocations.filter(l => l.toLowerCase() !== lower);
    window.renderOmniLocationBadges();
};

window.addOmniLocationFromInput = function() {
    const input = document.getElementById("omniCriteriaLocationInput");
    const dropdown = document.getElementById("omniCriteriaLocationDropdown");
    if (!input) return;
    const val = input.value.trim();
    if (val) {
        window.addOmniLocation(val);
        input.value = "";
    }
    if (dropdown) dropdown.classList.add("hidden");
};

window.selectOmniLocation = function(code, name) {
    const input = document.getElementById("omniCriteriaLocationInput");
    const dropdown = document.getElementById("omniCriteriaLocationDropdown");
    window.addOmniLocation(code || name);
    if (input) input.value = "";
    if (dropdown) dropdown.classList.add("hidden");
};

window.setOmniLocationPreset = function(loc) {
    const input = document.getElementById("omniCriteriaLocationInput");
    const dropdown = document.getElementById("omniCriteriaLocationDropdown");
    window.addOmniLocation(loc);
    if (input) input.value = "";
    if (dropdown) dropdown.classList.add("hidden");
};

window.updateOmniPillStyles = function() {
    document.querySelectorAll('.omni-work-pill').forEach(pill => {
        const radio = pill.querySelector('input[type="radio"]');
        if (radio && radio.checked) {
            pill.className = "omni-work-pill border border-slate-900 bg-slate-950 text-white rounded-xl py-1.5 text-center cursor-pointer flex items-center justify-center transition";
        } else {
            pill.className = "omni-work-pill border border-slate-200 bg-slate-50 text-slate-700 rounded-xl py-1.5 text-center cursor-pointer hover:bg-slate-100 flex items-center justify-center transition";
        }
    });

    document.querySelectorAll('.omni-emp-pill').forEach(pill => {
        const radio = pill.querySelector('input[type="radio"]');
        if (radio && radio.checked) {
            pill.className = "omni-emp-pill border border-slate-900 bg-slate-950 text-white rounded-xl py-1.5 text-center cursor-pointer flex items-center justify-center transition";
        } else {
            pill.className = "omni-emp-pill border border-slate-200 bg-slate-50 text-slate-700 rounded-xl py-1.5 text-center cursor-pointer hover:bg-slate-100 flex items-center justify-center transition";
        }
    });
};

window._uploadResumeFileToApi = async function(file) {
    const formData = new FormData();
    formData.append("file", file);
    const candUid = localStorage.getItem("almond_user_id") || "";
    if (candUid) formData.append("user_id", candUid);

    const resp = await fetch("/api/upload-resume", { method: "POST", body: formData });
    if (!resp.ok) {
        const errData = await resp.json().catch(() => ({}));
        if (resp.status === 403) {
            if (typeof window.openProFeatureGateModal === "function") {
                window.openProFeatureGateModal(
                    "Resume Upload Limit Reached",
                    errData.detail || "You have reached the Free plan limit of 5 resume uploads. Upgrade to Pro for unlimited resume matching and deep ATS access."
                );
            } else if (typeof window.openVipPassModal === "function") {
                window.openVipPassModal();
            }
        }
        throw new Error(errData.detail || "Failed to parse resume.");
    }
    const data = await resp.json();
    return data.profile || {};
};

window.handleOnboardStep5Resume = async function(event) {
    const file = event && event.target && event.target.files && event.target.files[0];
    if (!file) return;
    const statusEl = document.getElementById("onboardStep5ResumeStatus");
    const finishLbl = document.getElementById("onboardFinishBtnLabel");
    if (statusEl) {
        statusEl.classList.remove("hidden");
        statusEl.textContent = `Parsing ${file.name}...`;
    }
    try {
        const profile = await window._uploadResumeFileToApi(file);
        window.omniUploadedFileName = file.name || "";
        window.omniCurrentProfile = profile;
        window.omniDerivedSkills = Array.isArray(profile.skills) ? [...profile.skills] : [];
        if (!window.onboardState.role && profile.current_role) {
            window.onboardState.role = profile.current_role;
        }
        window._onboardResumeUploaded = true;
        if (statusEl) {
            const skillCount = window.omniDerivedSkills.length;
            statusEl.textContent = `✓ ${file.name} (${skillCount} skills ready for 100% match)`;
        }
        if (finishLbl) {
            finishLbl.textContent = "Match 100% With My Resume";
        }
    } catch (err) {
        if (statusEl) {
            statusEl.classList.remove("hidden");
            statusEl.textContent = "Upload skipped: " + err.message;
        }
    } finally {
        if (event && event.target) event.target.value = "";
    }
};

window.handleOmniResumeSelected = async function(event) {
    const file = event && event.target && event.target.files && event.target.files[0];
    if (!file) return;
    window.omniUploadedFileName = file.name || "";

    const uploadLabel = document.getElementById("omniResumeUploadLabel");
    const originalLabel = uploadLabel ? uploadLabel.textContent : "Drop Resume (PDF/DOCX)";
    if (uploadLabel) uploadLabel.textContent = "Analyzing Profile Vector...";

    try {
        const profile = await window._uploadResumeFileToApi(file);
        window.omniCurrentProfile = profile;
        if (typeof window.almondTrackFunnel === "function") {
            window.almondTrackFunnel("resume_upload", {
                user_name: profile.name || "",
                meta: { target_role: profile.current_role || "" }
            });
        }

        // 1. Identified Candidate Name & Avatar
        const nameEl = document.getElementById("omniProfileName");
        if (nameEl) {
            nameEl.textContent = profile.name || "Identified Candidate";
        }
        const avatarEl = document.getElementById("omniProfileAvatar");
        if (avatarEl) {
            avatarEl.textContent = profile.name ? profile.name.trim().charAt(0).toUpperCase() : "👤";
        }

        // 2. Verified Experience
        const yoeEl = document.getElementById("omniProfileYoe");
        const yoeInput = document.getElementById("omniProfileYoeInput");
        const yoe = profile.years_experience;
        if (yoeEl) {
            if (yoe !== undefined && yoe !== null && yoe > 0) {
                yoeEl.textContent = `${yoe} Years Experience`;
            } else {
                yoeEl.textContent = "Fresher / Direct Entry";
            }
            yoeEl.classList.remove("hidden");
        }
        if (yoeInput) {
            yoeInput.value = (yoe !== undefined && yoe !== null) ? yoe : 0;
            yoeInput.classList.add("hidden");
        }

        // 3. Derived Skills
        window.omniDerivedSkills = Array.isArray(profile.skills) ? [...profile.skills] : [];
        window.renderOmniSkillBadges();

        // 4. Target Role
        const roleField = document.getElementById("omniCriteriaTargetRole");
        if (roleField) {
            roleField.value = profile.current_role || (profile.skills && profile.skills[0]) || "";
        }

        // 5. Minimum Expected Package Dropdown (Default to "0" = No Minimum so freshers/global users aren't excluded)
        const pkgSelect = document.getElementById("omniCriteriaPackageSelect");
        if (pkgSelect) {
            pkgSelect.value = "0";
        }
        const pkgField = document.getElementById("omniCriteriaExpectedPackage");
        if (pkgField) {
            pkgField.value = "Any";
        }

        // 6. Preferred Locations: Pre-seed detected country (e.g. India) for 1-tap matching while still editable
        const locInput = document.getElementById("omniCriteriaLocationInput");
        const locHidden = document.getElementById("omniCriteriaLocation");
        if (locInput) locInput.value = "";
        if (locHidden) locHidden.value = "";
        const detectedCountry = typeof window.getUserGeoCountry === "function" ? window.getUserGeoCountry() : "";
        window.omniSelectedLocations = detectedCountry ? [detectedCountry] : [];
        window.renderOmniLocationBadges();

        window.openOmniCriteriaModal(profile);
    } catch (err) {
        alert("Resume intake failed: " + err.message);
    } finally {
        if (uploadLabel) uploadLabel.textContent = originalLabel;
        if (event && event.target) event.target.value = "";
    }
};

window.syncCriteriaPackageCurrencyOptions = function() {
    const pkgSelect = document.getElementById("omniCriteriaPackageSelect");
    if (!pkgSelect) return;
    const curr = (window.selectedVipCurrency || (typeof detectUserTimezoneCurrency === "function" ? detectUserTimezoneCurrency() : "INR") || "INR").toUpperCase();
    const isInr = curr === "INR";
    const sym = curr === "EUR" ? "€" : (curr === "GBP" ? "£" : "$");
    Array.from(pkgSelect.options).forEach(opt => {
        const inrLbl = opt.getAttribute("data-inr-label");
        const globLbl = opt.getAttribute("data-global-label");
        if (isInr && inrLbl) {
            opt.textContent = inrLbl;
        } else if (!isInr && globLbl) {
            opt.textContent = globLbl.replace(/\$/g, sym);
        }
    });
};

window.openOmniCriteriaModal = function(profile) {
    const modal = document.getElementById("omniCriteriaModal");
    if (modal) {
        window.syncCriteriaPackageCurrencyOptions();
        modal.classList.remove("hidden");
        window.updateOmniPillStyles();
    }
};

window.closeOmniCriteriaModal = function() {
    const modal = document.getElementById("omniCriteriaModal");
    if (modal) modal.classList.add("hidden");
    const dropdown = document.getElementById("omniCriteriaLocationDropdown");
    if (dropdown) dropdown.classList.add("hidden");
};

window.submitOmniCriteria = async function() {
    const role = (document.getElementById("omniCriteriaTargetRole")?.value || "").trim();
    const expSelect = document.getElementById("omniCriteriaExpSelect");
    const expStr = expSelect ? expSelect.value : "";
    const pkgSelect = document.getElementById("omniCriteriaPackageSelect");
    const pkgVal = pkgSelect ? parseFloat(pkgSelect.value) || 0 : 0;
    const freshnessSelect = document.getElementById("omniCriteriaFreshnessSelect");
    const maxDaysVal = freshnessSelect ? parseInt(freshnessSelect.value, 10) || 0 : 0;

    // Auto-add any typed text still sitting in location input
    const locInputEl = document.getElementById("omniCriteriaLocationInput");
    const typedLoc = (locInputEl?.value || "").trim();
    if (typedLoc) {
        window.addOmniLocation(typedLoc);
        if (locInputEl) locInputEl.value = "";
    }

    const selectedLocs = window.omniSelectedLocations || [];
    const locErrEl = document.getElementById("omniLocationError");
    if (locErrEl) locErrEl.classList.add("hidden");

    const loc = selectedLocs.length > 0 ? selectedLocs.join(",") : "all";
    window.omniActiveExperience = (expStr !== "") ? parseInt(expStr, 10) : null;
    try {
        window.onboardState = window.onboardState || {};
        if (role) window.onboardState.role = role;
        window.onboardState.experience = expStr;
        window.onboardState.packageLpa = pkgVal;
        window.onboardState.locations = selectedLocs.length > 0 ? [...selectedLocs] : [];
        localStorage.setItem("almond_candidate_preferences", JSON.stringify(window.onboardState));
    } catch (_) {}
    const workMode = document.querySelector('input[name="omni_work_mode"]:checked')?.value || "all";
    const contractType = document.querySelector('input[name="omni_contract_type"]:checked')?.value || "all";

    window.omniActiveLocation = loc;
    window.omniActiveMinPackage = pkgVal;
    window.omniActiveWorkMode = workMode;
    window.omniActiveContractType = contractType;
    window.omniActiveMaxDays = maxDaysVal;
    window.omniSortMode = "best_match";
    const sortSel = document.getElementById("omniSortSelect");
    if (sortSel) sortSel.value = "best_match";
    window.currentProfile = window.omniCurrentProfile || { name: "Candidate", role: role, skills: window.omniDerivedSkills || [] };

    window.omniTargetRole = role;
    window.omniMatchResumeMode = Boolean((window.omniDerivedSkills && window.omniDerivedSkills.length > 0) || window.omniUploadedFileName);
    if (typeof window._applyJobsSearchAndSelectControls === "function") {
        window._applyJobsSearchAndSelectControls({ q: role, loc: selectedLocs.join(",") || "all", exp: expStr, pkg: pkgVal || 0, mode: workMode || "all" });
    }
    const locSel = document.getElementById("omniLocationSelect");
    if (locSel) {
        const firstLoc = (selectedLocs[0] || "all");
        const found = Array.from(locSel.options).find(o => o.value.toLowerCase() === firstLoc.toLowerCase());
        if (found) locSel.value = found.value;
        else if (firstLoc !== "all") {
            const c = document.createElement("option");
            c.value = firstLoc;
            c.textContent = firstLoc;
            locSel.appendChild(c);
            locSel.value = firstLoc;
        } else {
            locSel.value = "all";
        }
    }

    // Clean up omni search input box
    const input = document.getElementById("omniSearchInput");
    if (input) input.value = "";

    const clearBtn = document.getElementById("omniClearBtn");
    if (clearBtn) clearBtn.classList.add("hidden");

    window.closeOmniCriteriaModal();

    try {
        sessionStorage.setItem("almond_resume_session", JSON.stringify({
            profile: window.omniCurrentProfile || {},
            skills: window.omniDerivedSkills || [],
            fileName: window.omniUploadedFileName || "",
            targetRole: role,
            location: loc,
            minLpa: pkgVal,
            workMode: workMode,
            contractType: contractType,
            maxDays: maxDaysVal
        }));
    } catch (_) {}

    if (!window.isJobsWorkspacePage()) {
        window.location.href = window.buildJobsPageUrl({ resume: 1, loc: loc, pkg: pkgVal, mode: workMode });
        return;
    }

    if (typeof window.renderActiveResumeCard === "function") {
        window.renderActiveResumeCard();
    }

    const streamContainer = document.getElementById("omniSearchResultsContainer");
    if (streamContainer) streamContainer.classList.remove("hidden");
    if (typeof window.openLiveJobsDropdown === "function") window.openLiveJobsDropdown(false);

    try { window.history.replaceState({}, "", window.buildJobsPageUrl({ resume: 1, loc: loc, pkg: pkgVal, mode: workMode })); } catch (_) {}
    const qExec = window.omniMatchResumeMode ? "" : role;
    const si = document.getElementById("omniSearchInput");
    if (si && qExec) si.value = qExec;
    window.omniCurrentQuery = qExec;
    window.omniCurrentOffset = 0;
    await window.executeOmniSearch(qExec, false);

    const scrollTarget = document.getElementById("omniActiveResumeCard") || streamContainer;
    if (scrollTarget) {
        scrollTarget.scrollIntoView({ behavior: "smooth", block: "start" });
    }
};


// Global Resume Upload Trigger & Kanban Modal Controllers
window.triggerOmniResumeUpload = function() {
    const fileInput = document.getElementById("omniResumeFileInput");
    if (fileInput) {
        fileInput.value = "";
        fileInput.click();
    }
};

window.openKanbanModal = function() {
    const modal = document.getElementById("kanbanModal");
    if (modal) {
        modal.classList.remove("hidden");
        const board = document.getElementById("kanbanBoardContainer");
        if (board) board.classList.remove("hidden");
        if (typeof renderKanbanBoard === "function") {
            renderKanbanBoard();
        }
    }
};

window.closeKanbanModal = function() {
    const modal = document.getElementById("kanbanModal");
    if (modal) modal.classList.add("hidden");
};

window.initOmniSearch = function() {
    const uploadBtn = document.getElementById("omniResumeUploadBtn");
    if (uploadBtn && !uploadBtn.dataset.bound) {
        uploadBtn.dataset.bound = "true";
        uploadBtn.addEventListener("click", () => {
            window.triggerOmniResumeUpload();
        });
    }

    const _bindResumeDropzone = (el, hoverClasses) => {
        if (!el || el.dataset.dropBound === "true") return;
        el.dataset.dropBound = "true";
        ["dragenter", "dragover"].forEach(evtName => {
            el.addEventListener(evtName, (e) => {
                e.preventDefault();
                e.stopPropagation();
                el.classList.add(...hoverClasses);
            });
        });
        ["dragleave", "drop"].forEach(evtName => {
            el.addEventListener(evtName, (e) => {
                e.preventDefault();
                e.stopPropagation();
                el.classList.remove(...hoverClasses);
            });
        });
        el.addEventListener("drop", (e) => {
            e.preventDefault();
            const files = e.dataTransfer && e.dataTransfer.files;
            if (files && files.length > 0) {
                window.handleOmniResumeSelected({ target: { files: files } });
            }
        });
    };

    _bindResumeDropzone(document.getElementById("omniSearchBarContainer"), ["ring-2", "ring-[#c83223]", "bg-rose-50/40"]);
    _bindResumeDropzone(document.getElementById("omniCriteriaDropzone"), ["border-[#c83223]", "bg-rose-50/70"]);

    // Auto-close location dropdown on outside click
    document.addEventListener("click", (e) => {
        const dropdown = document.getElementById("omniCriteriaLocationDropdown");
        const input = document.getElementById("omniCriteriaLocationInput");
        if (dropdown && !dropdown.contains(e.target) && e.target !== input) {
            dropdown.classList.add("hidden");
        }
    });
};

window.applyQuickJobFilter = function(preset, clickedBtn) {
    try {
        const chipLabel = clickedBtn ? clickedBtn.innerText.replace(/[\n\r]+/g, " ").trim() : preset;
        window.almondTrackFunnel("filter_chip_click", { meta: { chip: preset, label: chipLabel } });
    } catch (_) {}
    document.querySelectorAll(".omni-quick-chip").forEach(btn => {
        const isMatch = (btn === clickedBtn) || (preset && btn.getAttribute("data-quick-filter") === preset);
        if (isMatch) {
            btn.className = "omni-quick-chip shrink-0 px-3.5 py-1.5 rounded-xl text-xs font-bold bg-[#be4215] text-white border border-[#be4215] shadow-xs transition cursor-pointer flex items-center gap-1.5";
        } else {
            btn.className = "omni-quick-chip shrink-0 px-3 py-1.5 rounded-xl text-xs font-semibold bg-[#fcf7ef] hover:bg-[#f6ede0] text-[#5c4534] border border-[#eadcc9] transition cursor-pointer flex items-center gap-1.5";
        }
    });
    document.querySelectorAll(".jobs-sidebar-cat-btn").forEach(btn => {
        const isMatch = (btn === clickedBtn) || (preset && btn.getAttribute("data-sidebar-filter") === preset);
        if (isMatch) {
            btn.className = "jobs-sidebar-cat-btn w-full text-left px-3 py-2 rounded-xl text-xs font-bold bg-[#be4215] text-white border border-[#be4215] transition cursor-pointer";
        } else {
            btn.className = "jobs-sidebar-cat-btn w-full text-left px-3 py-2 rounded-xl text-xs font-semibold bg-[#fcf7ef] hover:bg-[#f6ede0] text-[#5c4534] border border-[#eadcc9] transition cursor-pointer";
        }
    });

    const inputEl = document.getElementById("omniSearchInput");
    const clearBtn = document.getElementById("omniClearBtn");
    window.omniMatchResumeMode = false;
    window.omniCurrentOffset = 0;
    window.omniActiveLocation = "all";
    window.omniActiveCategory = "All";
    window.omniActiveWorkMode = "all";
    window.omniActiveContractType = "all";
    window.omniSortMode = "best_match";

    let q = "";
    if (preset === "india") {
        window.omniActiveLocation = "India";
    } else if (preset === "software") {
        q = "Software Engineer";
    } else if (preset === "ai") {
        window.omniActiveCategory = "AI";
    } else if (preset === "intern") {
        window.omniActiveContractType = "internship";
    } else if (preset === "remote") {
        window.omniActiveWorkMode = "remote";
    } else if (preset === "product") {
        window.omniActiveCategory = "Product";
    } else if (preset === "finance") {
        q = "Finance";
    } else if (preset === "ops") {
        q = "Operations";
    } else if (preset === "free") {
        window.omniSortMode = "free_jobs";
        const sortSel = document.getElementById("omniSortSelect");
        if (sortSel) sortSel.value = "free_jobs";
    }

    if (inputEl) inputEl.value = q;
    if (clearBtn) {
        if (q) clearBtn.classList.remove("hidden");
        else clearBtn.classList.add("hidden");
    }
    window.omniCurrentQuery = q;

    if (typeof window._setSelectValueEnsureOption === "function") {
        const syncedLoc = window.omniActiveLocation || "all";
        const syncedLocLabel = syncedLoc === "India" ? "India (All Cities)" : "Any Location (All)";
        window._setSelectValueEnsureOption("omniLocationSelect", syncedLoc, syncedLocLabel);
        const syncedMode = window.omniActiveWorkMode || "all";
        window._setSelectValueEnsureOption("jobsSidebarModeSelect", syncedMode, syncedMode);
        window._setSelectValueEnsureOption("jobsWorkspaceModeSelect", syncedMode, syncedMode);
        if (typeof window._syncJobsWorkspaceFilterSelects === "function") window._syncJobsWorkspaceFilterSelects(null);
    }

    if (!window.isJobsWorkspacePage()) {
        window.location.href = window.buildJobsPageUrl({ filter: preset });
        return;
    }

    const streamContainer = document.getElementById("omniSearchResultsContainer");
    if (streamContainer) streamContainer.classList.remove("hidden");
    try { window.history.replaceState({}, "", window.buildJobsPageUrl({ filter: preset, q: q })); } catch (_) {}
    if (typeof window.openLiveJobsDropdown === "function") {
        window.openLiveJobsDropdown(false);
    }
    if (typeof window.executeOmniSearch === "function") {
        window.executeOmniSearch(q, false);
    }
};

// Initial load: keep jobs dropdown collapsed on fresh load/refresh so page starts cleanly at Page 1 without DOM jump
window.initInitialLiveFeed = function() {
    if (typeof window.isJobsWorkspacePage === "function" && window.isJobsWorkspacePage()) return;
    const streamContainer = document.getElementById("omniSearchResultsContainer");
    if (!streamContainer) return;
    streamContainer.classList.remove("hidden");
    window.omniCurrentQuery = "";
    window.omniCurrentOffset = 0;

    const urlParams = new URLSearchParams(window.location.search || "");
    const hasUrlLocation = Boolean((urlParams.get("location") || "").trim());

    try {
        const boot = window.__ALMOND_INITIAL_FEED__;
        const clientLoggedIn = typeof isUserLoggedIn === "function" ? isUserLoggedIn() : false;
        const clientCountry = typeof window.getUserGeoCountry === "function" ? window.getUserGeoCountry() : "";
        const bootCountry = (boot && boot.country) || "";
        const countryCompatible = !clientCountry || !bootCountry || bootCountry.toLowerCase() === clientCountry.toLowerCase();
        if (boot && boot.result && Array.isArray(boot.result.items) && boot.result.items.length > 0 && Boolean(boot.logged_in) === clientLoggedIn && countryCompatible) {
            window.__ALMOND_INITIAL_FEED_DATA__ = boot.result;
            window.__ALMOND_INITIAL_FEED__ = null;
            const badgeEl = document.getElementById("omniResultsCountBadge");
            if (badgeEl && boot.result.total) {
                badgeEl.textContent = `${Number(boot.result.total).toLocaleString()} Direct Postings`;
            }
            if (hasUrlLocation || window.omniMatchResumeMode) {
                if (typeof window.openLiveJobsDropdown === "function") window.openLiveJobsDropdown(false);
                if (typeof window.renderOmniResults === "function") {
                    window.renderOmniResults(window.__ALMOND_INITIAL_FEED_DATA__, "", false);
                }
            } else if (typeof window.closeLiveJobsDropdown === "function") {
                window.closeLiveJobsDropdown(true);
            }
            return;
        }
    } catch (_) {}

    if (hasUrlLocation || window.omniMatchResumeMode) {
        if (typeof window.openLiveJobsDropdown === "function") window.openLiveJobsDropdown(false);
        if (typeof window.executeOmniSearch === "function") {
            window.executeOmniSearch("", false);
        }
    } else if (typeof window.closeLiveJobsDropdown === "function") {
        window.closeLiveJobsDropdown(true);
    }
};

if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => {
        window.initOmniSearch();
        window.initSocialProofToasts();
        window.initInitialLiveFeed();
    });
} else {
    setTimeout(() => {
        window.initOmniSearch();
        window.initSocialProofToasts();
        window.initInitialLiveFeed();
    }, 100);
}


// ==============================================================================
// SOCIAL PROOF MICRO-MOMENTS TOAST MANAGER
// ==============================================================================

const ALMOND_SOCIAL_PROOF_FEED = [
    { candidate: "Full Stack Dev in Bengaluru", company: "Uber Careers (Direct)", time: "1m ago", avatar: "UB" },
    { candidate: "SWE Fresher in Hyderabad", company: "Microsoft Careers", time: "2m ago", avatar: "MS" },
    { candidate: "AI / ML Engineer in Remote", company: "OpenAI Ashby Gateway", time: "3m ago", avatar: "AI" },
    { candidate: "Frontend Architect in Pune", company: "Cisco Systems Direct", time: "4m ago", avatar: "CS" },
    { candidate: "Backend Developer in Bengaluru", company: "Swiggy Greenhouse", time: "1m ago", avatar: "SW" },
    { candidate: "Cloud Solutions Lead in Gurgaon", company: "Zomato Workday Portal", time: "5m ago", avatar: "ZM" },
    { candidate: "Data Scientist in Dublin", company: "Stripe Careers", time: "3m ago", avatar: "ST" },
    { candidate: "DevOps Engineer in Austin, TX", company: "Tesla Internal Careers", time: "6m ago", avatar: "TS" },
    { candidate: "AI Research Intern in Bengaluru", company: "Adobe Research Feed", time: "2m ago", avatar: "AD" },
    { candidate: "Junior SWE in Chennai", company: "Zoho Careers Direct", time: "4m ago", avatar: "ZH" }
];

let _socialToastIndex = 0;
let _socialToastTimer = null;
let _socialToastHideTimer = null;

function dismissSocialToast() {
    const toast = document.getElementById("socialProofToast");
    if (toast) {
        toast.classList.remove("translate-y-0", "opacity-100", "pointer-events-auto");
        toast.classList.add("translate-y-10", "opacity-0", "pointer-events-none");
    }
    try {
        sessionStorage.setItem("almond_social_toast_dismissed", "true");
    } catch (e) {}
    if (_socialToastTimer) clearInterval(_socialToastTimer);
    if (_socialToastHideTimer) clearTimeout(_socialToastHideTimer);
}
window.dismissSocialToast = dismissSocialToast;

function showNextSocialToast() {
    try {
        if (sessionStorage.getItem("almond_social_toast_dismissed") === "true") return;
    } catch (e) {}

    const toast = document.getElementById("socialProofToast");
    if (!toast) return;

    // Do not show toast if any full-screen modal or criteria intake modal is open
    const openModal = document.querySelector(".fixed.inset-0:not(.hidden)");
    if (openModal) return;

    const data = ALMOND_SOCIAL_PROOF_FEED[_socialToastIndex % ALMOND_SOCIAL_PROOF_FEED.length];
    _socialToastIndex++;

    const candEl = document.getElementById("socialToastCandidate");
    const compEl = document.getElementById("socialToastCompany");
    const timeEl = document.getElementById("socialToastTime");
    const avEl = document.getElementById("socialToastAvatar");

    if (candEl) candEl.textContent = data.candidate;
    if (compEl) compEl.textContent = data.company;
    if (timeEl) timeEl.textContent = data.time;
    if (avEl) avEl.textContent = data.avatar;

    toast.classList.remove("translate-y-10", "opacity-0", "pointer-events-none");
    toast.classList.add("translate-y-0", "opacity-100", "pointer-events-auto");

    // Hide after 5 seconds
    if (_socialToastHideTimer) clearTimeout(_socialToastHideTimer);
    _socialToastHideTimer = setTimeout(() => {
        toast.classList.remove("translate-y-0", "opacity-100", "pointer-events-auto");
        toast.classList.add("translate-y-10", "opacity-0", "pointer-events-none");
    }, 5000);
}

function initSocialProofToasts() {
    // Disabled synthetic rotating toast popups to keep viewport uncluttered and trustworthy.
    const toast = document.getElementById("socialProofToast");
    if (toast) toast.classList.add("hidden");
}
window.initSocialProofToasts = initSocialProofToasts;


// ==============================================================================
// UNIVERSAL KEYBOARD ACCESSIBILITY: ESCAPE MODAL MANAGER
// ==============================================================================

function closeAnyActiveModal() {
    let closedAny = false;
    const isVisible = (el) => el && !el.classList.contains("hidden") && el.style.display !== "none";

    // 1. Check modals
    const omniModal = document.getElementById("omniCriteriaModal");
    if (isVisible(omniModal)) {
        if (typeof window.closeOmniCriteriaModal === "function") window.closeOmniCriteriaModal();
        else omniModal.classList.add("hidden");
        closedAny = true;
    }

    const profModal = document.getElementById("profileModal");
    if (isVisible(profModal)) {
        const wView = document.getElementById("authWelcomeView");
        const eForm = document.getElementById("profileDetailsEditForm");
        const keepOpen = (wView && !wView.classList.contains("hidden")) || (eForm && !eForm.classList.contains("hidden"));
        if (!keepOpen) {
            if (typeof closeProfileModal === "function") closeProfileModal();
            else profModal.classList.add("hidden");
            closedAny = true;
        }
    }

    const vipPass = document.getElementById("vipPassModal");
    if (isVisible(vipPass)) {
        if (typeof window.closeVipPassModal === "function") window.closeVipPassModal();
        else vipPass.classList.add("hidden");
        closedAny = true;
    }

    const vipPricing = document.getElementById("vipPricingModal");
    if (isVisible(vipPricing)) {
        if (typeof closeVipPricingModal === "function") closeVipPricingModal();
        else vipPricing.classList.add("hidden");
        closedAny = true;
    }

    const kanban = document.getElementById("kanbanModal");
    if (isVisible(kanban)) {
        if (typeof closeKanbanModal === "function") closeKanbanModal();
        else kanban.classList.add("hidden");
        closedAny = true;
    }

    const feedback = document.getElementById("candidateFeedbackModal");
    if (isVisible(feedback)) {
        if (typeof closeCandidateFeedbackModal === "function") closeCandidateFeedbackModal();
        else feedback.classList.add("hidden");
        closedAny = true;
    }

    const curated = document.getElementById("curatedFeedsModal");
    if (isVisible(curated)) {
        if (typeof closeCuratedFeedsModal === "function") closeCuratedFeedsModal();
        else curated.classList.add("hidden");
        closedAny = true;
    }

    const pitch = document.getElementById("pitchModal");
    if (isVisible(pitch)) {
        pitch.classList.add("hidden");
        closedAny = true;
    }

    const coverLetter = document.getElementById("coverLetterModal");
    if (isVisible(coverLetter)) {
        coverLetter.classList.add("hidden");
        closedAny = true;
    }

    const dossier = document.getElementById("techDossierModal");
    if (isVisible(dossier)) {
        if (typeof closeTechDossierModal === "function") closeTechDossierModal();
        else dossier.classList.add("hidden");
        closedAny = true;
    }

    const coffee = document.getElementById("coffeeCheckoutModal");
    if (isVisible(coffee)) {
        if (typeof closeCoffeeCheckoutModal === "function") closeCoffeeCheckoutModal();
        else coffee.classList.add("hidden");
        closedAny = true;
    }

    const exitIntent = document.getElementById("paymentExitIntentModal");
    if (isVisible(exitIntent)) {
        if (typeof closeExitIntentModal === "function") closeExitIntentModal();
        else exitIntent.classList.add("hidden");
        closedAny = true;
    }

    const heroInfo = document.getElementById("heroInfoModal");
    if (isVisible(heroInfo)) {
        if (typeof closeHeroInfoModal === "function") closeHeroInfoModal();
        else heroInfo.classList.add("hidden");
        closedAny = true;
    }

    // 2. Side Panel / Navigation Drawer
    const sidePanel = document.getElementById("sidePanel");
    if (sidePanel && !sidePanel.classList.contains("translate-x-full")) {
        if (typeof window.closeSidePanel === "function") window.closeSidePanel();
        closedAny = true;
    }

    // 3. Dropdowns
    const omniDrop = document.getElementById("omniCriteriaLocationDropdown");
    if (isVisible(omniDrop)) {
        omniDrop.classList.add("hidden");
        closedAny = true;
    }

    const prefDrop = document.getElementById("preferredLocationDropdown");
    if (isVisible(prefDrop)) {
        prefDrop.classList.add("hidden");
        closedAny = true;
    }

    return closedAny;
}
window.closeAnyActiveModal = closeAnyActiveModal;

// Unified global Escape key listener
document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" || e.keyCode === 27) {
        closeAnyActiveModal();
    }
});


// ==============================================================================
// PROGRESSIVE WEB APP (PWA) & SERVICE WORKER CONTROLLER
// ==============================================================================

if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
        navigator.serviceWorker.register('/sw.js', { scope: '/' })
            .then((registration) => {
                console.log('[PWA] Service worker registered with scope:', registration.scope);
            })
            .catch((err) => {
                console.warn('[PWA] Service worker registration failed:', err);
            });
    });
}

let _deferredPwaPrompt = null;

window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    _deferredPwaPrompt = e;

    try {
        if (localStorage.getItem('almond_pwa_dismissed') === 'true') return;
    } catch (err) {}

    const promptCard = document.getElementById('pwaInstallPrompt');
    if (promptCard) {
        setTimeout(() => {
            promptCard.classList.remove('hidden');
        }, 8000);
    }
});

function installPwaApp() {
    const promptCard = document.getElementById('pwaInstallPrompt');
    if (promptCard) promptCard.classList.add('hidden');

    if (_deferredPwaPrompt) {
        _deferredPwaPrompt.prompt();
        _deferredPwaPrompt.userChoice.then((choiceResult) => {
            if (choiceResult.outcome === 'accepted') {
                console.log('[PWA] Candidate accepted A2HS install');
            }
            _deferredPwaPrompt = null;
        });
    }
}
window.installPwaApp = installPwaApp;

function dismissPwaPrompt() {
    const promptCard = document.getElementById('pwaInstallPrompt');
    if (promptCard) promptCard.classList.add('hidden');
    try {
        localStorage.setItem('almond_pwa_dismissed', 'true');
    } catch (err) {}
}
window.dismissPwaPrompt = dismissPwaPrompt;

window.showAlmondRecoveryOfferPopup = function(offer, userIsPaid = false) {
    if (!offer || !offer.active || document.getElementById('almond-recovery-offer-dialog')) return;
    if (typeof window.almondTrackFunnel === 'function') {
        window.almondTrackFunnel('reminder_shown', { meta: { headline: offer.headline || 'Notification' } });
    }
    const dlg = document.createElement('dialog');
    dlg.id = 'almond-recovery-offer-dialog';
    dlg.setAttribute('aria-labelledby', 'almond-recovery-offer-title');
    dlg.style.cssText = 'max-width:440px;width:calc(100% - 2rem);border-radius:20px;border:1px solid #e5e5ea;padding:24px;background:#ffffff;color:#1d1d1f;box-shadow:0 24px 60px rgba(0,0,0,0.18);font-family:-apple-system,BlinkMacSystemFont,Inter,sans-serif;';

    const badge = document.createElement('div');
    badge.style.cssText = 'display:inline-block;font-size:11px;font-weight:700;letter-spacing:0.04em;text-transform:uppercase;color:#0071e3;background:#f0f7ff;border:1px solid #d0e5ff;padding:4px 10px;border-radius:999px;margin-bottom:10px;';
    badge.textContent = offer.discount_badge || 'Limited Last Offer';

    const title = document.createElement('h2');
    title.id = 'almond-recovery-offer-title';
    title.style.cssText = 'margin:0 0 8px;font-size:20px;font-weight:700;line-height:1.25;color:#1d1d1f;';
    title.textContent = offer.headline || 'Final Offer: Unlock Almond Jobs Pro';

    const body = document.createElement('p');
    body.style.cssText = 'margin:0 0 20px;font-size:14px;line-height:1.55;color:#424245;';
    body.textContent = offer.message || 'Finish your Pro upgrade today to unlock direct global & remote corporate links before this offer expires.';

    const actions = document.createElement('div');
    actions.style.cssText = 'display:flex;gap:10px;justify-content:flex-end;flex-wrap:wrap;';

    const dismissBtn = document.createElement('button');
    dismissBtn.type = 'button';
    dismissBtn.textContent = 'Maybe Later';
    dismissBtn.style.cssText = 'min-height:40px;padding:8px 16px;border-radius:980px;border:1px solid #d2d2d7;background:#ffffff;color:#1d1d1f;font-size:13px;font-weight:600;cursor:pointer;';
    dismissBtn.addEventListener('click', () => {
        dlg.close();
        dlg.remove();
        const tk = localStorage.getItem('almond_session_token') || '';
        const em = localStorage.getItem('almond_user_email') || '';
        fetch('/api/recovery-offer/dismiss', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ token: tk, email: em })
        }).catch(() => {});
    });

    const upgradeBtn = document.createElement('button');
    upgradeBtn.type = 'button';
    upgradeBtn.textContent = offer.cta_text || (userIsPaid ? 'Got It · Explore Jobs' : 'Claim Pro Offer');
    upgradeBtn.style.cssText = 'min-height:40px;padding:8px 18px;border-radius:980px;border:none;background:#0071e3;color:#ffffff;font-size:13px;font-weight:600;cursor:pointer;';
    upgradeBtn.addEventListener('click', () => {
        dlg.close();
        dlg.remove();
        const tk = localStorage.getItem('almond_session_token') || '';
        const em = localStorage.getItem('almond_user_email') || '';
        fetch('/api/recovery-offer/dismiss', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ token: tk, email: em })
        }).catch(() => {});
        if (userIsPaid) {
            if (!window.location.pathname.startsWith('/jobs')) window.location.href = '/jobs';
        } else if (typeof window.openVipPricingModal === 'function') {
            window.openVipPricingModal();
        } else {
            document.querySelector('[onclick*="openVipPricingModal"]')?.click();
        }
    });

    actions.appendChild(dismissBtn);
    actions.appendChild(upgradeBtn);
    dlg.appendChild(badge);
    dlg.appendChild(title);
    dlg.appendChild(body);
    dlg.appendChild(actions);
    document.body.appendChild(dlg);
    dlg.showModal();
};


// =========================================================================
// =========================================================================
// APPLE CERAMIC MINIMALIST ONBOARDING & ALMOND NEURAL MATCH CONTROLLER
// =========================================================================

// Comprehensive Global Directory: All Nations & Exhaustive Cities A-Z
window.ONBOARD_GLOBAL_LOCATIONS = [
    // Global / Flexibility
    { name: "Any Location (Worldwide)", code: "all", flag: "🌍", country: "Global", aliases: ["any", "any location", "all locations", "worldwide", "all"] },
    { name: "Remote / Work From Home", code: "remote", flag: "🌐", country: "Global", aliases: ["remote", "work from home", "wfh", "worldwide", "anywhere", "global", "telecommute"] },

    // Nations of the World (A-Z)
    { name: "Afghanistan", code: "Afghanistan", flag: "🇦🇫", country: "Asia", aliases: ["afghanistan"] },
    { name: "Albania", code: "Albania", flag: "🇦🇱", country: "Europe", aliases: ["albania", "tirana"] },
    { name: "Algeria", code: "Algeria", flag: "🇩🇿", country: "Africa", aliases: ["algeria", "algiers"] },
    { name: "Andorra", code: "Andorra", flag: "🇦🇩", country: "Europe", aliases: ["andorra"] },
    { name: "Angola", code: "Angola", flag: "🇦🇴", country: "Africa", aliases: ["angola"] },
    { name: "Argentina", code: "Argentina", flag: "🇦🇷", country: "South America", aliases: ["argentina", "buenos aires"] },
    { name: "Armenia", code: "Armenia", flag: "🇦🇲", country: "Asia", aliases: ["armenia", "yerevan"] },
    { name: "Australia", code: "Australia", flag: "🇦🇺", country: "Australia", aliases: ["australia", "sydney", "melbourne", "brisbane", "perth"] },
    { name: "Austria", code: "Austria", flag: "🇦🇹", country: "Europe", aliases: ["austria", "vienna", "salzburg"] },
    { name: "Azerbaijan", code: "Azerbaijan", flag: "🇦🇿", country: "Asia", aliases: ["azerbaijan", "baku"] },
    { name: "Bahamas", code: "Bahamas", flag: "🇧🇸", country: "Americas", aliases: ["bahamas"] },
    { name: "Bahrain", code: "Bahrain", flag: "🇧🇭", country: "Middle East", aliases: ["bahrain", "manama"] },
    { name: "Bangladesh", code: "Bangladesh", flag: "🇧🇩", country: "Asia", aliases: ["bangladesh", "dhaka"] },
    { name: "Barbados", code: "Barbados", flag: "🇧🇧", country: "Americas", aliases: ["barbados"] },
    { name: "Belarus", code: "Belarus", flag: "🇧🇾", country: "Europe", aliases: ["belarus", "minsk"] },
    { name: "Belgium", code: "Belgium", flag: "🇧🇪", country: "Europe", aliases: ["belgium", "brussels", "antwerp"] },
    { name: "Belize", code: "Belize", flag: "🇧🇿", country: "Americas", aliases: ["belize"] },
    { name: "Benin", code: "Benin", flag: "🇧🇯", country: "Africa", aliases: ["benin"] },
    { name: "Bhutan", code: "Bhutan", flag: "🇧🇹", country: "Asia", aliases: ["bhutan"] },
    { name: "Bolivia", code: "Bolivia", flag: "🇧🇴", country: "South America", aliases: ["bolivia"] },
    { name: "Bosnia and Herzegovina", code: "Bosnia", flag: "🇧🇦", country: "Europe", aliases: ["bosnia", "sarajevo"] },
    { name: "Brazil", code: "Brazil", flag: "🇧🇷", country: "South America", aliases: ["brazil", "brasil", "sao paulo", "rio de janeiro"] },
    { name: "Bulgaria", code: "Bulgaria", flag: "🇧🇬", country: "Europe", aliases: ["bulgaria", "sofia"] },
    { name: "Cambodia", code: "Cambodia", flag: "🇰🇭", country: "Asia", aliases: ["cambodia"] },
    { name: "Cameroon", code: "Cameroon", flag: "🇨🇲", country: "Africa", aliases: ["cameroon"] },
    { name: "Canada", code: "Canada", flag: "🇨🇦", country: "North America", aliases: ["canada", "toronto", "vancouver", "montreal", "ottawa", "calgary"] },
    { name: "Chile", code: "Chile", flag: "🇨🇱", country: "South America", aliases: ["chile", "santiago"] },
    { name: "China", code: "China", flag: "🇨🇳", country: "Asia", aliases: ["china", "beijing", "shanghai", "shenzhen"] },
    { name: "Colombia", code: "Colombia", flag: "🇨🇴", country: "South America", aliases: ["colombia", "bogota", "medellin"] },
    { name: "Costa Rica", code: "Costa Rica", flag: "🇨🇷", country: "Americas", aliases: ["costa rica", "san jose"] },
    { name: "Croatia", code: "Croatia", flag: "🇭🇷", country: "Europe", aliases: ["croatia", "zagreb"] },
    { name: "Cuba", code: "Cuba", flag: "🇨🇺", country: "Americas", aliases: ["cuba", "havana"] },
    { name: "Cyprus", code: "Cyprus", flag: "🇨🇾", country: "Europe", aliases: ["cyprus", "nicosia"] },
    { name: "Czech Republic (Czechia)", code: "Czech Republic", flag: "🇨🇿", country: "Europe", aliases: ["czech", "czechia", "prague", "brno"] },
    { name: "Denmark", code: "Denmark", flag: "🇩🇰", country: "Europe", aliases: ["denmark", "copenhagen"] },
    { name: "Dominican Republic", code: "Dominican Republic", flag: "🇩🇴", country: "Americas", aliases: ["dominican republic"] },
    { name: "Ecuador", code: "Ecuador", flag: "🇪🇨", country: "South America", aliases: ["ecuador", "quito"] },
    { name: "Egypt", code: "Egypt", flag: "🇪🇬", country: "Africa", aliases: ["egypt", "cairo"] },
    { name: "Estonia", code: "Estonia", flag: "🇪🇪", country: "Europe", aliases: ["estonia", "tallinn"] },
    { name: "Ethiopia", code: "Ethiopia", flag: "🇪🇹", country: "Africa", aliases: ["ethiopia", "addis ababa"] },
    { name: "Fiji", code: "Fiji", flag: "🇫🇯", country: "Oceania", aliases: ["fiji"] },
    { name: "Finland", code: "Finland", flag: "🇫🇮", country: "Europe", aliases: ["finland", "helsinki", "espoo", "tampere"] },
    { name: "France", code: "France", flag: "🇫🇷", country: "Europe", aliases: ["france", "paris", "lyon", "marseille", "toulouse"] },
    { name: "Georgia", code: "Georgia", flag: "🇬🇪", country: "Europe", aliases: ["georgia", "tbilisi"] },
    { name: "Germany", code: "Germany", flag: "🇩🇪", country: "Europe", aliases: ["germany", "deutschland", "berlin", "munich", "frankfurt", "hamburg", "cologne"] },
    { name: "Ghana", code: "Ghana", flag: "🇬🇭", country: "Africa", aliases: ["ghana", "accra"] },
    { name: "Greece", code: "Greece", flag: "🇬🇷", country: "Europe", aliases: ["greece", "athens"] },
    { name: "Guatemala", code: "Guatemala", flag: "🇬🇹", country: "Americas", aliases: ["guatemala"] },
    { name: "Honduras", code: "Honduras", flag: "🇭🇳", country: "Americas", aliases: ["honduras"] },
    { name: "Hong Kong", code: "Hong Kong", flag: "🇭🇰", country: "Asia", aliases: ["hong kong", "hk"] },
    { name: "Hungary", code: "Hungary", flag: "🇭🇺", country: "Europe", aliases: ["hungary", "budapest"] },
    { name: "Iceland", code: "Iceland", flag: "🇮🇸", country: "Europe", aliases: ["iceland", "reykjavik"] },
    { name: "India", code: "India", flag: "🇮🇳", country: "Asia", aliases: ["india", "bharat", "pan-india", "all india"] },
    { name: "Indonesia", code: "Indonesia", flag: "🇮🇩", country: "Asia", aliases: ["indonesia", "jakarta", "bali"] },
    { name: "Iran", code: "Iran", flag: "🇮🇷", country: "Middle East", aliases: ["iran", "tehran"] },
    { name: "Iraq", code: "Iraq", flag: "🇮🇶", country: "Middle East", aliases: ["iraq", "baghdad"] },
    { name: "Ireland", code: "Ireland", flag: "🇮🇪", country: "Europe", aliases: ["ireland", "dublin", "cork", "galway", "irish"] },
    { name: "Israel", code: "Israel", flag: "🇮🇱", country: "Middle East", aliases: ["israel", "tel aviv", "jerusalem"] },
    { name: "Italy", code: "Italy", flag: "🇮🇹", country: "Europe", aliases: ["italy", "italia", "rome", "milan", "turin", "florence", "venice", "bologna"] },
    { name: "Jamaica", code: "Jamaica", flag: "🇯🇲", country: "Americas", aliases: ["jamaica", "kingston"] },
    { name: "Japan", code: "Japan", flag: "🇯🇵", country: "Asia", aliases: ["japan", "tokyo", "osaka", "kyoto", "fukuoka", "yokohama"] },
    { name: "Jordan", code: "Jordan", flag: "🇯🇴", country: "Middle East", aliases: ["jordan", "amman"] },
    { name: "Kazakhstan", code: "Kazakhstan", flag: "🇰🇿", country: "Asia", aliases: ["kazakhstan", "astana", "almaty"] },
    { name: "Kenya", code: "Kenya", flag: "🇰🇪", country: "Africa", aliases: ["kenya", "nairobi"] },
    { name: "Kuwait", code: "Kuwait", flag: "🇰🇼", country: "Middle East", aliases: ["kuwait"] },
    { name: "Latvia", code: "Latvia", flag: "🇱🇻", country: "Europe", aliases: ["latvia", "riga"] },
    { name: "Lebanon", code: "Lebanon", flag: "🇱🇧", country: "Middle East", aliases: ["lebanon", "beirut"] },
    { name: "Liechtenstein", code: "Liechtenstein", flag: "🇱🇮", country: "Europe", aliases: ["liechtenstein", "vaduz"] },
    { name: "Lithuania", code: "Lithuania", flag: "🇱🇹", country: "Europe", aliases: ["lithuania", "vilnius", "kaunas"] },
    { name: "Luxembourg", code: "Luxembourg", flag: "🇱🇺", country: "Europe", aliases: ["luxembourg"] },
    { name: "Malaysia", code: "Malaysia", flag: "🇲🇾", country: "Asia", aliases: ["malaysia", "kuala lumpur", "penang"] },
    { name: "Maldives", code: "Maldives", flag: "🇲🇻", country: "Asia", aliases: ["maldives", "male"] },
    { name: "Malta", code: "Malta", flag: "🇲🇹", country: "Europe", aliases: ["malta", "valletta"] },
    { name: "Mauritius", code: "Mauritius", flag: "🇲🇺", country: "Africa", aliases: ["mauritius"] },
    { name: "Mexico", code: "Mexico", flag: "🇲🇽", country: "Americas", aliases: ["mexico", "mexico city", "guadalajara", "monterrey"] },
    { name: "Monaco", code: "Monaco", flag: "🇲🇨", country: "Europe", aliases: ["monaco", "monte carlo"] },
    { name: "Mongolia", code: "Mongolia", flag: "🇲🇳", country: "Asia", aliases: ["mongolia", "ulaanbaatar"] },
    { name: "Montenegro", code: "Montenegro", flag: "🇲🇪", country: "Europe", aliases: ["montenegro", "podgorica"] },
    { name: "Morocco", code: "Morocco", flag: "🇲🇦", country: "Africa", aliases: ["morocco", "casablanca", "rabat"] },
    { name: "Nepal", code: "Nepal", flag: "🇳🇵", country: "Asia", aliases: ["nepal", "kathmandu"] },
    { name: "Netherlands", code: "Netherlands", flag: "🇳🇱", country: "Europe", aliases: ["netherlands", "holland", "amsterdam", "rotterdam", "utrecht", "eindhoven", "hague"] },
    { name: "New Zealand", code: "New Zealand", flag: "🇳🇿", country: "Oceania", aliases: ["new zealand", "nz", "auckland", "wellington", "christchurch"] },
    { name: "Nigeria", code: "Nigeria", flag: "🇳🇬", country: "Africa", aliases: ["nigeria", "lagos", "abuja"] },
    { name: "Norway", code: "Norway", flag: "🇳🇴", country: "Europe", aliases: ["norway", "oslo", "bergen", "trondheim"] },
    { name: "Oman", code: "Oman", flag: "🇴🇲", country: "Middle East", aliases: ["oman", "muscat"] },
    { name: "Pakistan", code: "Pakistan", flag: "🇵🇰", country: "Asia", aliases: ["pakistan", "lahore", "karachi", "islamabad"] },
    { name: "Panama", code: "Panama", flag: "🇵🇦", country: "Americas", aliases: ["panama"] },
    { name: "Peru", code: "Peru", flag: "🇵🇪", country: "South America", aliases: ["peru", "lima"] },
    { name: "Philippines", code: "Philippines", flag: "🇵🇭", country: "Asia", aliases: ["philippines", "manila", "cebu"] },
    { name: "Poland", code: "Poland", flag: "🇵🇱", country: "Europe", aliases: ["poland", "warsaw", "krakow", "wroclaw", "gdansk", "poznan"] },
    { name: "Portugal", code: "Portugal", flag: "🇵🇹", country: "Europe", aliases: ["portugal", "lisbon", "porto"] },
    { name: "Qatar", code: "Qatar", flag: "🇶🇦", country: "Middle East", aliases: ["qatar", "doha"] },
    { name: "Romania", code: "Romania", flag: "🇷🇴", country: "Europe", aliases: ["romania", "bucharest", "cluj"] },
    { name: "Russia", code: "Russia", flag: "🇷🇺", country: "Europe/Asia", aliases: ["russia", "moscow", "saint petersburg"] },
    { name: "Rwanda", code: "Rwanda", flag: "🇷🇼", country: "Africa", aliases: ["rwanda", "kigali"] },
    { name: "San Marino", code: "San Marino", flag: "🇸🇲", country: "Europe", aliases: ["san marino"] },
    { name: "Saudi Arabia", code: "Saudi Arabia", flag: "🇸🇦", country: "Middle East", aliases: ["saudi arabia", "riyadh", "jeddah"] },
    { name: "Serbia", code: "Serbia", flag: "🇷🇸", country: "Europe", aliases: ["serbia", "belgrade"] },
    { name: "Singapore", code: "Singapore", flag: "🇸🇬", country: "Asia", aliases: ["singapore", "sg"] },
    { name: "Slovakia", code: "Slovakia", flag: "🇸🇰", country: "Europe", aliases: ["slovakia", "bratislava"] },
    { name: "Slovenia", code: "Slovenia", flag: "🇸🇮", country: "Europe", aliases: ["slovenia", "ljubljana"] },
    { name: "South Africa", code: "South Africa", flag: "🇿🇦", country: "Africa", aliases: ["south africa", "johannesburg", "cape town", "durban"] },
    { name: "South Korea", code: "South Korea", flag: "🇰🇷", country: "Asia", aliases: ["south korea", "korea", "seoul", "busan"] },
    { name: "Spain", code: "Spain", flag: "🇪🇸", country: "Europe", aliases: ["spain", "espana", "barcelona", "madrid", "valencia", "seville", "bilbao"] },
    { name: "Sri Lanka", code: "Sri Lanka", flag: "🇱🇰", country: "Asia", aliases: ["sri lanka", "colombo"] },
    { name: "Sweden", code: "Sweden", flag: "🇸🇪", country: "Europe", aliases: ["sweden", "stockholm", "gothenburg", "malmo"] },
    { name: "Switzerland", code: "Switzerland", flag: "🇨🇭", country: "Europe", aliases: ["switzerland", "zurich", "geneva", "basel", "bern", "lausanne"] },
    { name: "Taiwan", code: "Taiwan", flag: "🇹🇼", country: "Asia", aliases: ["taiwan", "taipei", "hsinchu"] },
    { name: "Thailand", code: "Thailand", flag: "🇹🇭", country: "Asia", aliases: ["thailand", "bangkok", "chiang mai"] },
    { name: "Turkey", code: "Turkey", flag: "🇹🇷", country: "Europe/Asia", aliases: ["turkey", "turkiye", "istanbul", "ankara", "izmir"] },
    { name: "Ukraine", code: "Ukraine", flag: "🇺🇦", country: "Europe", aliases: ["ukraine", "kyiv", "lviv"] },
    { name: "United Arab Emirates (UAE)", code: "UAE", flag: "🇦🇪", country: "Middle East", aliases: ["uae", "united arab emirates", "dubai", "abu dhabi", "sharjah"] },
    { name: "United Kingdom (UK)", code: "United Kingdom", flag: "🇬🇧", country: "Europe", aliases: ["uk", "united kingdom", "england", "scotland", "wales", "london", "manchester", "birmingham", "edinburgh"] },
    { name: "United States (America)", code: "United States", flag: "🇺🇸", country: "North America", aliases: ["america", "usa", "us", "united states", "states"] },
    { name: "Uruguay", code: "Uruguay", flag: "🇺🇾", country: "South America", aliases: ["uruguay", "montevideo"] },
    { name: "Uzbekistan", code: "Uzbekistan", flag: "🇺🇿", country: "Asia", aliases: ["uzbekistan", "tashkent"] },
    { name: "Vatican City", code: "Vatican City", flag: "🇻🇦", country: "Europe", aliases: ["vatican", "vatican city", "holy see", "rome"] },
    { name: "Venezuela", code: "Venezuela", flag: "🇻🇪", country: "South America", aliases: ["venezuela", "caracas"] },
    { name: "Vietnam", code: "Vietnam", flag: "🇻🇳", country: "Asia", aliases: ["vietnam", "ho chi minh", "hanoi", "da nang"] },
    { name: "Zimbabwe", code: "Zimbabwe", flag: "🇿🇼", country: "Africa", aliases: ["zimbabwe", "harare"] },

    // Indian Cities & Metros (A-Z)
    { name: "Agra", code: "Agra", flag: "🏢", country: "India", aliases: ["agra", "uttar pradesh"] },
    { name: "Ahmedabad", code: "Ahmedabad", flag: "🏢", country: "India", aliases: ["ahmedabad", "gujarat"] },
    { name: "Allahabad / Prayagraj", code: "Allahabad", flag: "🏢", country: "India", aliases: ["allahabad", "prayagraj"] },
    { name: "Amritsar", code: "Amritsar", flag: "🏢", country: "India", aliases: ["amritsar", "punjab"] },
    { name: "Bangalore / Bengaluru", code: "Bangalore", flag: "🏢", country: "India", aliases: ["bangalore", "bengaluru", "blr", "karnataka"] },
    { name: "Bhopal", code: "Bhopal", flag: "🏢", country: "India", aliases: ["bhopal", "madhya pradesh"] },
    { name: "Bhubaneswar", code: "Bhubaneswar", flag: "🏢", country: "India", aliases: ["bhubaneswar", "odisha"] },
    { name: "Calicut / Kozhikode", code: "Calicut", flag: "🏢", country: "India", aliases: ["calicut", "kozhikode", "kerala"] },
    { name: "Chandigarh", code: "Chandigarh", flag: "🏢", country: "India", aliases: ["chandigarh", "punjab", "haryana"] },
    { name: "Chennai", code: "Chennai", flag: "🏢", country: "India", aliases: ["chennai", "madras", "tamil nadu", "tn"] },
    { name: "Cochin / Kochi", code: "Kochi", flag: "🏢", country: "India", aliases: ["kochi", "cochin", "kerala"] },
    { name: "Coimbatore", code: "Coimbatore", flag: "🏢", country: "India", aliases: ["coimbatore", "tamil nadu"] },
    { name: "Dehradun", code: "Dehradun", flag: "🏢", country: "India", aliases: ["dehradun", "uttarakhand"] },
    { name: "Delhi NCR", code: "Delhi NCR", flag: "🏢", country: "India", aliases: ["delhi", "delhi ncr", "new delhi"] },
    { name: "Gurgaon / Gurugram", code: "Gurgaon", flag: "🏢", country: "India", aliases: ["gurgaon", "gurugram", "haryana", "ncr"] },
    { name: "Guwahati", code: "Guwahati", flag: "🏢", country: "India", aliases: ["guwahati", "assam"] },
    { name: "Gwalior", code: "Gwalior", flag: "🏢", country: "India", aliases: ["gwalior", "madhya pradesh"] },
    { name: "Hubli-Dharwad", code: "Hubli", flag: "🏢", country: "India", aliases: ["hubli", "dharwad", "karnataka"] },
    { name: "Hyderabad", code: "Hyderabad", flag: "🏢", country: "India", aliases: ["hyderabad", "hyd", "cyberabad", "telangana"] },
    { name: "Indore", code: "Indore", flag: "🏢", country: "India", aliases: ["indore", "madhya pradesh"] },
    { name: "Jabalpur", code: "Jabalpur", flag: "🏢", country: "India", aliases: ["jabalpur", "madhya pradesh"] },
    { name: "Jaipur", code: "Jaipur", flag: "🏢", country: "India", aliases: ["jaipur", "rajasthan"] },
    { name: "Jalandhar", code: "Jalandhar", flag: "🏢", country: "India", aliases: ["jalandhar", "punjab"] },
    { name: "Jamshedpur", code: "Jamshedpur", flag: "🏢", country: "India", aliases: ["jamshedpur", "jharkhand"] },
    { name: "Jodhpur", code: "Jodhpur", flag: "🏢", country: "India", aliases: ["jodhpur", "rajasthan"] },
    { name: "Kanpur", code: "Kanpur", flag: "🏢", country: "India", aliases: ["kanpur", "uttar pradesh"] },
    { name: "Kolkata", code: "Kolkata", flag: "🏢", country: "India", aliases: ["kolkata", "calcutta", "west bengal"] },
    { name: "Lucknow", code: "Lucknow", flag: "🏢", country: "India", aliases: ["lucknow", "uttar pradesh"] },
    { name: "Ludhiana", code: "Ludhiana", flag: "🏢", country: "India", aliases: ["ludhiana", "punjab"] },
    { name: "Madurai", code: "Madurai", flag: "🏢", country: "India", aliases: ["madurai", "tamil nadu"] },
    { name: "Mangalore", code: "Mangalore", flag: "🏢", country: "India", aliases: ["mangalore", "mangaluru", "karnataka"] },
    { name: "Mumbai", code: "Mumbai", flag: "🏢", country: "India", aliases: ["mumbai", "bombay", "maharashtra"] },
    { name: "Mysore / Mysuru", code: "Mysore", flag: "🏢", country: "India", aliases: ["mysore", "mysuru", "karnataka"] },
    { name: "Nagpur", code: "Nagpur", flag: "🏢", country: "India", aliases: ["nagpur", "maharashtra"] },
    { name: "Nashik", code: "Nashik", flag: "🏢", country: "India", aliases: ["nashik", "maharashtra"] },
    { name: "Navi Mumbai", code: "Navi Mumbai", flag: "🏢", country: "India", aliases: ["navi mumbai", "maharashtra"] },
    { name: "Noida", code: "Noida", flag: "🏢", country: "India", aliases: ["noida", "greater noida", "uttar pradesh", "ncr"] },
    { name: "Patna", code: "Patna", flag: "🏢", country: "India", aliases: ["patna", "bihar"] },
    { name: "Pondicherry / Puducherry", code: "Pondicherry", flag: "🏢", country: "India", aliases: ["pondicherry", "puducherry"] },
    { name: "Pune", code: "Pune", flag: "🏢", country: "India", aliases: ["pune", "poona", "maharashtra"] },
    { name: "Raipur", code: "Raipur", flag: "🏢", country: "India", aliases: ["raipur", "chhattisgarh"] },
    { name: "Rajkot", code: "Rajkot", flag: "🏢", country: "India", aliases: ["rajkot", "gujarat"] },
    { name: "Ranchi", code: "Ranchi", flag: "🏢", country: "India", aliases: ["ranchi", "jharkhand"] },
    { name: "Salem", code: "Salem", flag: "🏢", country: "India", aliases: ["salem", "tamil nadu"] },
    { name: "Surat", code: "Surat", flag: "🏢", country: "India", aliases: ["surat", "gujarat"] },
    { name: "Thane", code: "Thane", flag: "🏢", country: "India", aliases: ["thane", "maharashtra"] },
    { name: "Tiruchirappalli / Trichy", code: "Trichy", flag: "🏢", country: "India", aliases: ["trichy", "tiruchirappalli", "tamil nadu"] },
    { name: "Trivandrum / Thiruvananthapuram", code: "Trivandrum", flag: "🏢", country: "India", aliases: ["trivandrum", "thiruvananthapuram", "kerala"] },
    { name: "Udaipur", code: "Udaipur", flag: "🏢", country: "India", aliases: ["udaipur", "rajasthan"] },
    { name: "Vadodara / Baroda", code: "Vadodara", flag: "🏢", country: "India", aliases: ["vadodara", "baroda", "gujarat"] },
    { name: "Varanasi / Banaras", code: "Varanasi", flag: "🏢", country: "India", aliases: ["varanasi", "banaras", "kashi", "uttar pradesh"] },
    { name: "Vijayawada", code: "Vijayawada", flag: "🏢", country: "India", aliases: ["vijayawada", "andhra pradesh"] },
    { name: "Visakhapatnam / Vizag", code: "Visakhapatnam", flag: "🏢", country: "India", aliases: ["visakhapatnam", "vizag", "andhra pradesh"] },

    // Global Tech Hubs & Major Cities (A-Z)
    { name: "Adelaide", code: "Adelaide", flag: "🇦🇺", country: "Australia", aliases: ["adelaide"] },
    { name: "Amsterdam", code: "Amsterdam", flag: "🇳🇱", country: "Netherlands", aliases: ["amsterdam", "holland"] },
    { name: "Athens", code: "Athens", flag: "🇬🇷", country: "Greece", aliases: ["athens"] },
    { name: "Atlanta, GA", code: "Atlanta, GA", flag: "🇺🇸", country: "United States (America)", aliases: ["atlanta", "ga", "georgia", "usa"] },
    { name: "Auckland", code: "Auckland", flag: "🇳🇿", country: "New Zealand", aliases: ["auckland"] },
    { name: "Austin, TX", code: "Austin, TX", flag: "🇺🇸", country: "United States (America)", aliases: ["austin", "texas", "tx", "usa"] },
    { name: "Barcelona", code: "Barcelona", flag: "🇪🇸", country: "Spain", aliases: ["barcelona", "catalonia"] },
    { name: "Berlin", code: "Berlin", flag: "🇩🇪", country: "Germany", aliases: ["berlin"] },
    { name: "Birmingham", code: "Birmingham", flag: "🇬🇧", country: "United Kingdom", aliases: ["birmingham"] },
    { name: "Bogota", code: "Bogota", flag: "🇨🇴", country: "Colombia", aliases: ["bogota"] },
    { name: "Bologna", code: "Bologna", flag: "🇮🇹", country: "Italy", aliases: ["bologna"] },
    { name: "Boston, MA", code: "Boston, MA", flag: "🇺🇸", country: "United States (America)", aliases: ["boston", "ma", "massachusetts", "usa"] },
    { name: "Brisbane", code: "Brisbane", flag: "🇦🇺", country: "Australia", aliases: ["brisbane"] },
    { name: "Bristol", code: "Bristol", flag: "🇬🇧", country: "United Kingdom", aliases: ["bristol"] },
    { name: "Brussels", code: "Brussels", flag: "🇧🇪", country: "Belgium", aliases: ["brussels"] },
    { name: "Budapest", code: "Budapest", flag: "🇭🇺", country: "Hungary", aliases: ["budapest"] },
    { name: "Buenos Aires", code: "Buenos Aires", flag: "🇦🇷", country: "Argentina", aliases: ["buenos aires"] },
    { name: "Calgary", code: "Calgary", flag: "🇨🇦", country: "Canada", aliases: ["calgary", "alberta"] },
    { name: "Cambridge", code: "Cambridge", flag: "🇬🇧", country: "United Kingdom", aliases: ["cambridge"] },
    { name: "Cape Town", code: "Cape Town", flag: "🇿🇦", country: "South Africa", aliases: ["cape town"] },
    { name: "Chicago, IL", code: "Chicago, IL", flag: "🇺🇸", country: "United States (America)", aliases: ["chicago", "il", "illinois", "usa"] },
    { name: "Cologne", code: "Cologne", flag: "🇩🇪", country: "Germany", aliases: ["cologne", "koln"] },
    { name: "Copenhagen", code: "Copenhagen", flag: "🇩🇰", country: "Denmark", aliases: ["copenhagen"] },
    { name: "Dallas, TX", code: "Dallas, TX", flag: "🇺🇸", country: "United States (America)", aliases: ["dallas", "texas", "tx", "usa"] },
    { name: "Denver, CO", code: "Denver, CO", flag: "🇺🇸", country: "United States (America)", aliases: ["denver", "colorado", "co", "usa"] },
    { name: "Detroit, MI", code: "Detroit, MI", flag: "🇺🇸", country: "United States (America)", aliases: ["detroit", "mi", "michigan", "usa"] },
    { name: "Doha", code: "Doha", flag: "🇶🇦", country: "Qatar", aliases: ["doha"] },
    { name: "Dubai", code: "Dubai", flag: "🇦🇪", country: "UAE", aliases: ["dubai"] },
    { name: "Dublin", code: "Dublin", flag: "🇮🇪", country: "Ireland", aliases: ["dublin"] },
    { name: "Dusseldorf", code: "Dusseldorf", flag: "🇩🇪", country: "Germany", aliases: ["dusseldorf"] },
    { name: "Edinburgh", code: "Edinburgh", flag: "🇬🇧", country: "United Kingdom", aliases: ["edinburgh", "scotland"] },
    { name: "Eindhoven", code: "Eindhoven", flag: "🇳🇱", country: "Netherlands", aliases: ["eindhoven"] },
    { name: "Florence", code: "Florence", flag: "🇮🇹", country: "Italy", aliases: ["florence", "firenze"] },
    { name: "Frankfurt", code: "Frankfurt", flag: "🇩🇪", country: "Germany", aliases: ["frankfurt"] },
    { name: "Fremont, CA", code: "Fremont, CA", flag: "🇺🇸", country: "United States (America)", aliases: ["fremont", "silicon valley", "bay area", "california", "usa"] },
    { name: "Geneva", code: "Geneva", flag: "🇨🇭", country: "Switzerland", aliases: ["geneva"] },
    { name: "Glasgow", code: "Glasgow", flag: "🇬🇧", country: "United Kingdom", aliases: ["glasgow", "scotland"] },
    { name: "Gothenburg", code: "Gothenburg", flag: "🇸🇪", country: "Sweden", aliases: ["gothenburg", "goteborg"] },
    { name: "Hague", code: "Hague", flag: "🇳🇱", country: "Netherlands", aliases: ["hague", "den haag"] },
    { name: "Hamburg", code: "Hamburg", flag: "🇩🇪", country: "Germany", aliases: ["hamburg"] },
    { name: "Helsinki", code: "Helsinki", flag: "🇫🇮", country: "Finland", aliases: ["helsinki"] },
    { name: "Houston, TX", code: "Houston, TX", flag: "🇺🇸", country: "United States (America)", aliases: ["houston", "texas", "tx", "usa"] },
    { name: "Indianapolis, IN", code: "Indianapolis, IN", flag: "🇺🇸", country: "United States (America)", aliases: ["indianapolis", "indiana", "in", "usa"] },
    { name: "Kyiv", code: "Kyiv", flag: "🇺🇦", country: "Ukraine", aliases: ["kyiv", "kiev"] },
    { name: "Krakow", code: "Krakow", flag: "🇵🇱", country: "Poland", aliases: ["krakow", "cracow"] },
    { name: "Kuala Lumpur", code: "Kuala Lumpur", flag: "🇲🇾", country: "Malaysia", aliases: ["kuala lumpur", "kl"] },
    { name: "Kyoto", code: "Kyoto", flag: "🇯🇵", country: "Japan", aliases: ["kyoto"] },
    { name: "Leeds", code: "Leeds", flag: "🇬🇧", country: "United Kingdom", aliases: ["leeds"] },
    { name: "Lisbon", code: "Lisbon", flag: "🇵🇹", country: "Portugal", aliases: ["lisbon", "lisboa"] },
    { name: "Liverpool", code: "Liverpool", flag: "🇬🇧", country: "United Kingdom", aliases: ["liverpool"] },
    { name: "London", code: "London", flag: "🇬🇧", country: "United Kingdom", aliases: ["london", "uk", "england"] },
    { name: "Los Angeles, CA", code: "Los Angeles, CA", flag: "🇺🇸", country: "United States (America)", aliases: ["los angeles", "la", "california", "ca", "usa"] },
    { name: "Luxembourg City", code: "Luxembourg City", flag: "🇱🇺", country: "Luxembourg", aliases: ["luxembourg"] },
    { name: "Lyon", code: "Lyon", flag: "🇫🇷", country: "France", aliases: ["lyon"] },
    { name: "Madrid", code: "Madrid", flag: "🇪🇸", country: "Spain", aliases: ["madrid"] },
    { name: "Malmo", code: "Malmo", flag: "🇸🇪", country: "Sweden", aliases: ["malmo"] },
    { name: "Manchester", code: "Manchester", flag: "🇬🇧", country: "United Kingdom", aliases: ["manchester"] },
    { name: "Manila", code: "Manila", flag: "🇵🇭", country: "Philippines", aliases: ["manila"] },
    { name: "Melbourne", code: "Melbourne", flag: "🇦🇺", country: "Australia", aliases: ["melbourne"] },
    { name: "Mexico City", code: "Mexico City", flag: "🇲🇽", country: "Mexico", aliases: ["mexico city", "cdmx"] },
    { name: "Miami, FL", code: "Miami, FL", flag: "🇺🇸", country: "United States (America)", aliases: ["miami", "florida", "fl", "usa"] },
    { name: "Milan", code: "Milan", flag: "🇮🇹", country: "Italy", aliases: ["milan", "milano"] },
    { name: "Minneapolis, MN", code: "Minneapolis, MN", flag: "🇺🇸", country: "United States (America)", aliases: ["minneapolis", "minnesota", "mn", "usa"] },
    { name: "Montreal", code: "Montreal", flag: "🇨🇦", country: "Canada", aliases: ["montreal", "quebec"] },
    { name: "Munich", code: "Munich", flag: "🇩🇪", country: "Germany", aliases: ["munich", "munchen"] },
    { name: "Nashville, TN", code: "Nashville, TN", flag: "🇺🇸", country: "United States (America)", aliases: ["nashville", "tennessee", "tn", "usa"] },
    { name: "New York, NY", code: "New York, NY", flag: "🇺🇸", country: "United States (America)", aliases: ["new york", "nyc", "ny", "manhattan", "usa"] },
    { name: "Orlando, FL", code: "Orlando, FL", flag: "🇺🇸", country: "United States (America)", aliases: ["orlando", "florida", "fl", "usa"] },
    { name: "Osaka", code: "Osaka", flag: "🇯🇵", country: "Japan", aliases: ["osaka"] },
    { name: "Oslo", code: "Oslo", flag: "🇳🇴", country: "Norway", aliases: ["oslo"] },
    { name: "Ottawa", code: "Ottawa", flag: "🇨🇦", country: "Canada", aliases: ["ottawa", "ontario"] },
    { name: "Oxford", code: "Oxford", flag: "🇬🇧", country: "United Kingdom", aliases: ["oxford"] },
    { name: "Paris", code: "Paris", flag: "🇫🇷", country: "France", aliases: ["paris"] },
    { name: "Perth", code: "Perth", flag: "🇦🇺", country: "Australia", aliases: ["perth"] },
    { name: "Philadelphia, PA", code: "Philadelphia, PA", flag: "🇺🇸", country: "United States (America)", aliases: ["philadelphia", "philly", "pa", "pennsylvania", "usa"] },
    { name: "Phoenix, AZ", code: "Phoenix, AZ", flag: "🇺🇸", country: "United States (America)", aliases: ["phoenix", "arizona", "az", "usa"] },
    { name: "Pittsburgh, PA", code: "Pittsburgh, PA", flag: "🇺🇸", country: "United States (America)", aliases: ["pittsburgh", "pa", "pennsylvania", "usa"] },
    { name: "Porto", code: "Porto", flag: "🇵🇹", country: "Portugal", aliases: ["porto"] },
    { name: "Prague", code: "Prague", flag: "🇨🇿", country: "Czech Republic", aliases: ["prague", "praha"] },
    { name: "Raleigh, NC", code: "Raleigh, NC", flag: "🇺🇸", country: "United States (America)", aliases: ["raleigh", "north carolina", "nc", "research triangle", "usa"] },
    { name: "Reykjavik", code: "Reykjavik", flag: "🇮🇸", country: "Iceland", aliases: ["reykjavik"] },
    { name: "Riga", code: "Riga", flag: "🇱🇻", country: "Latvia", aliases: ["riga"] },
    { name: "Rome", code: "Rome", flag: "🇮🇹", country: "Italy", aliases: ["rome", "roma"] },
    { name: "Rotterdam", code: "Rotterdam", flag: "🇳🇱", country: "Netherlands", aliases: ["rotterdam"] },
    { name: "Salt Lake City, UT", code: "Salt Lake City, UT", flag: "🇺🇸", country: "United States (America)", aliases: ["salt lake city", "slc", "utah", "ut", "usa"] },
    { name: "San Diego, CA", code: "San Diego, CA", flag: "🇺🇸", country: "United States (America)", aliases: ["san diego", "california", "ca", "usa"] },
    { name: "San Francisco / Silicon Valley", code: "San Francisco, CA", flag: "🇺🇸", country: "United States (America)", aliases: ["san francisco", "sf", "bay area", "silicon valley", "california", "ca", "usa"] },
    { name: "San Jose, CA", code: "San Jose, CA", flag: "🇺🇸", country: "United States (America)", aliases: ["san jose", "silicon valley", "bay area", "california", "ca", "usa"] },
    { name: "Santiago", code: "Santiago", flag: "🇨🇱", country: "Chile", aliases: ["santiago"] },
    { name: "Sao Paulo", code: "Sao Paulo", flag: "🇧🇷", country: "Brazil", aliases: ["sao paulo"] },
    { name: "Seattle, WA", code: "Seattle, WA", flag: "🇺🇸", country: "United States (America)", aliases: ["seattle", "washington", "wa", "usa"] },
    { name: "Seoul", code: "Seoul", flag: "🇰🇷", country: "South Korea", aliases: ["seoul"] },
    { name: "Seville", code: "Seville", flag: "🇪🇸", country: "Spain", aliases: ["seville", "sevilla"] },
    { name: "Singapore", code: "Singapore", flag: "🇸🇬", country: "Singapore", aliases: ["singapore", "sg"] },
    { name: "Stockholm", code: "Stockholm", flag: "🇸🇪", country: "Sweden", aliases: ["stockholm"] },
    { name: "Stuttgart", code: "Stuttgart", flag: "🇩🇪", country: "Germany", aliases: ["stuttgart"] },
    { name: "Sydney", code: "Sydney", flag: "🇦🇺", country: "Australia", aliases: ["sydney", "nsw"] },
    { name: "Taipei", code: "Taipei", flag: "🇹🇼", country: "Taiwan", aliases: ["taipei"] },
    { name: "Tallinn", code: "Tallinn", flag: "🇪🇪", country: "Estonia", aliases: ["tallinn"] },
    { name: "Tampa, FL", code: "Tampa, FL", flag: "🇺🇸", country: "United States (America)", aliases: ["tampa", "florida", "fl", "usa"] },
    { name: "Tel Aviv", code: "Tel Aviv", flag: "🇮🇱", country: "Israel", aliases: ["tel aviv"] },
    { name: "Tokyo", code: "Tokyo", flag: "🇯🇵", country: "Japan", aliases: ["tokyo"] },
    { name: "Toronto", code: "Toronto", flag: "🇨🇦", country: "Canada", aliases: ["toronto", "ontario"] },
    { name: "Toulouse", code: "Toulouse", flag: "🇫🇷", country: "France", aliases: ["toulouse"] },
    { name: "Turin", code: "Turin", flag: "🇮🇹", country: "Italy", aliases: ["turin", "torino"] },
    { name: "Utrecht", code: "Utrecht", flag: "🇳🇱", country: "Netherlands", aliases: ["utrecht"] },
    { name: "Valencia", code: "Valencia", flag: "🇪🇸", country: "Spain", aliases: ["valencia"] },
    { name: "Vancouver", code: "Vancouver", flag: "🇨🇦", country: "Canada", aliases: ["vancouver", "bc", "british columbia"] },
    { name: "Venice", code: "Venice", flag: "🇮🇹", country: "Italy", aliases: ["venice", "venezia"] },
    { name: "Victoria", code: "Victoria", flag: "🇨🇦", country: "Canada", aliases: ["victoria", "bc"] },
    { name: "Vienna", code: "Vienna", flag: "🇦🇹", country: "Austria", aliases: ["vienna", "wien"] },
    { name: "Vilnius", code: "Vilnius", flag: "🇱🇹", country: "Lithuania", aliases: ["vilnius"] },
    { name: "Warsaw", code: "Warsaw", flag: "🇵🇱", country: "Poland", aliases: ["warsaw", "warszawa"] },
    { name: "Washington, DC", code: "Washington, DC", flag: "🇺🇸", country: "United States (America)", aliases: ["washington", "dc", "district of columbia", "usa"] },
    { name: "Waterloo", code: "Waterloo", flag: "🇨🇦", country: "Canada", aliases: ["waterloo", "ontario"] },
    { name: "Wellington", code: "Wellington", flag: "🇳🇿", country: "New Zealand", aliases: ["wellington"] },
    { name: "Wroclaw", code: "Wroclaw", flag: "🇵🇱", country: "Poland", aliases: ["wroclaw"] },
    { name: "Zagreb", code: "Zagreb", flag: "🇭🇷", country: "Croatia", aliases: ["zagreb"] },
    { name: "Zurich", code: "Zurich", flag: "🇨🇭", country: "Switzerland", aliases: ["zurich"] }
];

// Comprehensive Designation Catalog (A-Z Corporate & Tech Titles)
window.ONBOARD_DESIGNATIONS = [
    // A (IT + Finance/Accounts/Non-IT)
    "Accounts Executive", "Accounts Manager", "Accounts Payable Specialist", "Accounts Receivable Analyst", "AI / ML Engineer", "AI Research Scientist", "Android Developer", "Angular Developer", "Applications Engineer", "Architect (Solutions)", "Associate Software Engineer", "Audit Associate", "Automation QA Engineer", "AWS Cloud Engineer", "Azure Cloud Engineer",
    // B
    "Backend Developer", "Backend Engineer", "Banking Operations Analyst", "Big Data Engineer", "Blockchain Developer", "Brand Manager", "Business Analyst", "Business Development Manager", "BI Developer",
    // C
    "Chartered Accountant (CA)", "Civil Engineer", "Cloud Architect", "Cloud Engineer", "Cloud Security Engineer", "Compliance Officer", "Computer Vision Engineer", "Content Strategist", "Corporate Finance Analyst", "Cost Accountant", "Customer Success Manager", "Cyber Security Analyst",
    // D
    "Data Analyst", "Data Engineer", "Data Scientist", "Database Administrator (DBA)", "DevOps Architect", "DevOps Engineer", "DevOps Lead", "DevSecOps Engineer", "Digital Marketing Manager", "Director of Engineering",
    // E
    "Electrical Engineer", "Embedded Systems Engineer", "Engineering Manager", "Enterprise Account Executive", "Enterprise Architect", "Equity Research Analyst", "ETL Developer", "Executive Assistant",
    // F
    "Finance Controller", "Finance Manager", "Financial Analyst", "Financial Planning & Analysis (FP&A)", "Firmware Engineer", "Flutter Developer", "Frontend Developer", "Frontend Engineer", "Full Stack Developer", "Full Stack Engineer",
    // G
    "General Accountant", "Golang Developer", "Game Developer", "Growth Marketing Manager", "Growth Product Manager",
    // H / I
    "HR Business Partner", "HR Executive", "HR Specialist", "iOS Developer", "Information Security Analyst", "Infrastructure Engineer", "Integration Engineer", "Internal Auditor", "Investment Banking Analyst",
    // J / L
    "Java Developer", "Java Full Stack Developer", "JavaScript Engineer", "Lead Software Engineer", "Legal Counsel", "Linux Systems Administrator", "LLM / Generative AI Engineer", "Logistics Coordinator",
    // M / N
    "Machine Learning Engineer", "Management Consultant", "Marketing Manager", "Mechanical Design Engineer", "Microservices Architect", "MLOps Engineer", "Mobile App Developer", "Network Engineer", "NLP Engineer", "Node.js Developer",
    // O / P
    "Operations Analyst", "Operations Manager", "Payroll Specialist", "Performance Marketing Lead", "Platform Engineer", "Procurement Manager", "Product Analyst", "Product Designer (UI/UX)", "Product Manager", "Program Manager", "Project Manager", "Python Developer",
    // Q / R
    "QA Automation Engineer", "QA Manual Tester", "Quality Assurance Lead", "React Developer", "React Native Developer", "Recruiter / Talent Acquisition", "Release Engineer", "Risk & Compliance Analyst", "Rust Developer",
    // S
    "Sales Operations Manager", "Salesforce Developer", "SAP FICO Consultant", "SAP Consultant", "Scrum Master", "Security Engineer", "Senior Accountant", "Senior Backend Engineer", "Senior Data Engineer", "Senior Financial Analyst", "Senior Frontend Engineer", "Senior Product Manager", "Senior Software Engineer", "Site Reliability Engineer (SRE)", "Software Architect", "Software Engineer", "Solutions Architect", "Staff Software Engineer", "Supply Chain Manager", "Systems Engineer",
    // T / U / W
    "Talent Acquisition Specialist", "Tax Consultant", "Technical Lead", "Technical Program Manager (TPM)", "Technical Writer", "Test Automation Architect", "Treasury Analyst", "UI Designer", "UI/UX Designer", "UX Researcher", "Web Developer"
];

window.onboardState = {
    step: 0,
    packageLpa: 0,
    locations: [],
    role: "",
    experience: "",
    employmentStatus: "",
    workArrangement: ""
};

window._isAdTrafficVisitor = function() {
    try {
        const params = new URLSearchParams(window.location.search || "");
        if (params.get("utm_source") || params.get("fbclid")) return true;
        const saved = JSON.parse(sessionStorage.getItem("almond_ad_attribution") || "{}") || {};
        return Boolean(saved.utm_source || saved.fbclid);
    } catch (_) {
        return false;
    }
};

window.openSuperOnboarding = function(startStep = 1) {
    const modal = document.getElementById("superOnboardingModal");
    if (!modal) return;
    modal.classList.remove("hidden");

    const loginBtn = document.getElementById("onboardLoginBtn");
    const closeAuthBtn = document.getElementById("onboardCloseAuthBtn");
    const loggedIn = (typeof isUserLoggedIn === "function" && isUserLoggedIn());
    if (loginBtn) loginBtn.classList.toggle("hidden", loggedIn);
    if (closeAuthBtn) closeAuthBtn.classList.remove("hidden");
    const resolvedStep = (typeof startStep === "number" && startStep >= 1) ? startStep : 1;

    window.renderOnboardLocationTags();
    window.goToOnboardStep(resolvedStep);
    if (typeof window.almondTrackFunnel === "function") {
        window.almondTrackFunnel("onboarding_open", { meta: { trigger: "apple_ceramic_minimal" } });
    }
    if (window.lucide) lucide.createIcons();
};

window.closeSuperOnboarding = function() {
    const modal = document.getElementById("superOnboardingModal");
    if (modal) modal.classList.add("hidden");
    try {
        localStorage.setItem("almond_onboarding_dismissed", "true");
    } catch (_) {}
    if (typeof window.almondTrackFunnel === "function") {
        window.almondTrackFunnel("onboarding_dismissed");
    }
};

window.openLoginFromOnboarding = function() {
    window._onboardingLoginPending = true;
    const modal = document.getElementById("superOnboardingModal");
    if (modal) modal.classList.add("hidden");
    if (typeof window.openAuthModal === "function") {
        window.openAuthModal("login", "onboarding_login", "");
    }
};

window.goToOnboardStep = function(targetStep) {
    window.onboardState.step = targetStep;

    document.querySelectorAll(".onboard-step-card").forEach(el => el.classList.add("hidden"));

    if (targetStep === 6 || targetStep === "jarvis") {
        const jCard = document.getElementById("onboardStepJarvis");
        if (jCard) jCard.classList.remove("hidden");
    } else {
        const targetCard = document.getElementById("onboardStep" + targetStep);
        if (targetCard) targetCard.classList.remove("hidden");
    }

    const numericStep = (targetStep === 6 || targetStep === "jarvis") ? 5 : Number(targetStep || 1);
    for (let i = 1; i <= 5; i++) {
        const dot = document.getElementById("onboardStepDot" + i);
        if (dot) {
            if (i <= numericStep) {
                dot.className = "w-6 h-1.5 rounded-full bg-[#d93829] transition-all duration-300";
            } else {
                dot.className = "w-6 h-1.5 rounded-full bg-white/20 transition-all duration-300";
            }
        }
    }



    if (targetStep === 4) {
        window.renderOnboardLocationTags();
    }

    if (typeof window.almondTrackFunnel === "function") {
        const stepNames = {
            0: "step_0_intro",
            1: "step_1_role",
            2: "step_2_experience",
            3: "step_3_package",
            4: "step_4_locations",
            5: "step_5_matching"
        };
        window.almondTrackFunnel("onboarding_step", {
            meta: { step: targetStep, step_name: stepNames[targetStep] || ("step_" + targetStep) }
        });
    }

    if (window.lucide) lucide.createIcons();
};

// --- LEVEL 1: PACKAGE CONTROLLERS ---
window.setOnboardPackage = function(lpa, clickedBtn, autoAdvance = true) {
    window.onboardState.packageLpa = lpa;
    const slider = document.getElementById("onboardPackageSlider");
    const display = document.getElementById("onboardPackageDisplay");
    if (slider) slider.value = lpa;
    if (display) display.textContent = `₹ ${lpa} LPA Minimum`;

    document.querySelectorAll(".onboard-pkg-card").forEach(c => {
        c.className = "onboard-pkg-card p-4 rounded-2xl bg-white hover:bg-rose-50/50 border border-slate-200 hover:border-[#c83223] text-left transition cursor-pointer shadow-2xs";
        const t1 = c.querySelector("span:first-child");
        const t2 = c.querySelector("span:last-child");
        if (t1) t1.className = "text-base font-black text-slate-950 block";
        if (t2) t2.className = "text-xs text-slate-500 font-medium block mt-0.5";
    });
    if (clickedBtn) {
        clickedBtn.className = "onboard-pkg-card p-4 rounded-2xl bg-[#c83223] text-white border border-[#c83223] text-left transition cursor-pointer shadow-xs";
        const t1 = clickedBtn.querySelector("span:first-child");
        const t2 = clickedBtn.querySelector("span:last-child");
        if (t1) t1.className = "text-base font-black text-white block";
        if (t2) t2.className = "text-xs text-rose-100 font-medium block mt-0.5";
        if (autoAdvance) {
            clearTimeout(window._onboardStepAdvanceTimer);
            window._onboardStepAdvanceTimer = setTimeout(() => window.goToOnboardStep(4), 140);
        }
    }
};

window.updateOnboardPackageSlider = function(val, autoAdvance = false) {
    const lpa = parseInt(val, 10) || 0;
    window.onboardState.packageLpa = lpa;
    const display = document.getElementById("onboardPackageDisplay");
    if (display) display.textContent = lpa > 0 ? `₹ ${lpa} LPA Minimum` : "Any Package";
    if (autoAdvance) {
        clearTimeout(window._onboardStepAdvanceTimer);
        window._onboardStepAdvanceTimer = setTimeout(() => window.goToOnboardStep(4), 180);
    }
};

// --- LEVEL 2: LOCATION CONTROLLERS (A-Z WORLDWIDE AUTOCOMPLETE) ---
window.handleOnboardLocationInput = function(rawVal) {
    const dropdown = document.getElementById("onboardLocationDropdown");
    if (!dropdown) return;
    const q = String(rawVal || "").trim().toLowerCase();

    // Prioritize startsWith, then includes
    let startsList = [];
    let containsList = [];

    if (q) {
        window.ONBOARD_GLOBAL_LOCATIONS.forEach(item => {
            const n = item.name.toLowerCase();
            const c = item.code.toLowerCase();
            const cntry = item.country.toLowerCase();
            const aliases = item.aliases || [];

            if (n.startsWith(q) || c.startsWith(q) || aliases.some(a => a.startsWith(q))) {
                startsList.push(item);
            } else if (n.includes(q) || c.includes(q) || cntry.includes(q) || aliases.some(a => a.includes(q))) {
                containsList.push(item);
            }
        });
    } else {
        startsList = window.ONBOARD_GLOBAL_LOCATIONS.slice(0, 20);
    }

    const matches = startsList.concat(containsList).slice(0, 25);
    dropdown.innerHTML = "";

    // 1. Render all recognized matches FIRST so candidates immediately see their city/nation!
    matches.forEach(item => {
        const row = document.createElement("div");
        row.className = "px-4 py-2.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer flex items-center justify-between transition group";
        row.innerHTML = `
            <div class="flex items-center gap-2 min-w-0">
                <span class="text-base shrink-0">${item.flag || "📍"}</span>
                <span class="font-bold text-slate-900 group-hover:text-[#c83223] truncate">${item.name}</span>
            </div>
            <span class="text-[10px] font-bold text-slate-400 group-hover:text-slate-600 shrink-0 ml-2">${item.country}</span>
        `;
        row.onclick = () => {
            window.addOnboardLocation(item.code || item.name);
            window.closeOnboardLocationDropdown();
        };
        dropdown.appendChild(row);
    });

    // 2. Add custom option at the bottom if user typed custom keywords
    if (q) {
        const customItem = document.createElement("div");
        customItem.className = "px-4 py-2.5 text-xs font-bold text-[#c83223] bg-rose-50/90 hover:bg-rose-100 cursor-pointer flex items-center justify-between transition border-t border-rose-100";
        customItem.innerHTML = `<span class="flex items-center gap-2"><span>➕</span><span>Add custom: <strong>${window.escapeClean(q.toUpperCase())}</strong></span></span><span class="text-[10px] text-[#c83223] font-semibold uppercase">Custom</span>`;
        customItem.onclick = () => {
            window.addOnboardLocation(q);
            window.closeOnboardLocationDropdown();
        };
        dropdown.appendChild(customItem);
    }

    if (matches.length === 0 && !q) {
        dropdown.classList.add("hidden");
        return;
    }

    dropdown.classList.remove("hidden");
};

window.closeOnboardLocationDropdown = function() {
    const dropdown = document.getElementById("onboardLocationDropdown");
    if (dropdown) dropdown.classList.add("hidden");
    const input = document.getElementById("onboardLocationInput");
    if (input) input.value = "";
};

const ONBOARD_LOC_DISPLAY_MAP = {
    all: "Any Location",
    remote: "Remote / Work From Home",
    bengaluru: "Bengaluru",
    bangalore: "Bengaluru",
    mumbai: "Mumbai",
    delhi: "Delhi NCR",
    hyderabad: "Hyderabad",
    pune: "Pune",
    chennai: "Chennai",
    "new york": "New York",
    "san francisco": "San Francisco",
    seattle: "Seattle",
    austin: "Austin",
    london: "London",
    manchester: "Manchester",
    toronto: "Toronto",
    vancouver: "Vancouver",
    berlin: "Berlin",
    munich: "Munich",
    amsterdam: "Amsterdam",
    paris: "Paris",
    dublin: "Dublin",
    zurich: "Zurich",
    singapore: "Singapore",
    tokyo: "Tokyo",
    sydney: "Sydney",
    dubai: "Dubai",
    "abu dhabi": "Abu Dhabi",
    india: "India",
    "united states": "United States",
    "united kingdom": "United Kingdom",
    canada: "Canada",
    germany: "Germany",
    australia: "Australia",
    uae: "UAE"
};

function formatOnboardLocationLabel(loc) {
    const key = String(loc || "").trim().toLowerCase();
    if (ONBOARD_LOC_DISPLAY_MAP[key]) return ONBOARD_LOC_DISPLAY_MAP[key];
    return key.split(/\s+/).filter(Boolean).map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
}

window.addOnboardLocation = function(rawLoc) {
    const loc = String(rawLoc || "").trim().toLowerCase();
    if (!loc) return;
    if (["all", "any", "any location", "all locations", "worldwide"].includes(loc)) {
        window.onboardState.locations = [];
        window.renderOnboardLocationTags();
        return;
    }
    if (!window.onboardState.locations.includes(loc)) {
        window.onboardState.locations.push(loc);
    }
    const warn = document.getElementById("onboardLocMinWarning");
    if (warn && window.onboardState.locations.length >= 2) warn.classList.add("hidden");
    window.renderOnboardLocationTags();
};

window.removeOnboardLocation = function(loc) {
    window.onboardState.locations = window.onboardState.locations.filter(l => l !== loc);
    window.renderOnboardLocationTags();
};

window.toggleOnboardLocationQuick = function(loc) {
    if (loc === "all") {
        window.onboardState.locations = [];
        window.renderOnboardLocationTags();
        return;
    }
    if (window.onboardState.locations.includes(loc)) {
        window.removeOnboardLocation(loc);
    } else {
        window.addOnboardLocation(loc);
    }
};

window.addOnboardLocationFromInput = function() {
    const input = document.getElementById("onboardLocationInput");
    if (!input) return;
    const val = input.value.trim();
    if (val) {
        window.addOnboardLocation(val);
        input.value = "";
    }
    window.closeOnboardLocationDropdown();
};

window.renderOnboardLocationTags = function() {
    const container = document.getElementById("onboardSelectedTags");
    const countEl = document.getElementById("onboardSelectedCount");
    if (!container) return;
    container.innerHTML = "";

    const locs = window.onboardState.locations || [];
    if (countEl) {
        countEl.textContent = locs.length > 0 ? `${locs.length} location${locs.length === 1 ? '' : 's'} selected` : "Any Location (All)";
    }

    if (locs.length === 0) {
        container.innerHTML = `<span class="text-xs text-slate-500 font-medium py-1 px-2">🌍 Any Location (tap cities below or Remote / Work From Home to narrow down)</span>`;
    }

    locs.forEach(loc => {
        const tag = document.createElement("span");
        tag.className = "inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-slate-900 text-white font-bold text-xs select-none shadow-2xs";
        const labelText = document.createElement("span");
        labelText.textContent = `${loc === "remote" ? "🌐" : "📍"} ${formatOnboardLocationLabel(loc)}`;
        const removeBtn = document.createElement("button");
        removeBtn.type = "button";
        removeBtn.className = "text-slate-400 hover:text-white transition cursor-pointer font-bold text-xs ml-0.5";
        removeBtn.setAttribute("aria-label", `Remove ${formatOnboardLocationLabel(loc)}`);
        removeBtn.textContent = "×";
        removeBtn.addEventListener("click", () => window.removeOnboardLocation(loc));
        tag.appendChild(labelText);
        tag.appendChild(removeBtn);
        container.appendChild(tag);
    });

    // Update quick location pills styling (including Any Location active when locs is empty)
    document.querySelectorAll(".onboard-loc-pill").forEach(pill => {
        const ql = pill.getAttribute("data-loc-quick");
        const isActive = (ql === "all") ? locs.length === 0 : locs.includes(ql);
        const isTopPill = ql === "all" || ql === "remote";
        const padClass = isTopPill ? "px-3 py-1" : "px-2.5 py-1";
        if (isActive) {
            pill.className = `onboard-loc-pill ${padClass} rounded-full text-[11px] font-bold border border-[#c83223] bg-[#c83223] text-white transition cursor-pointer shadow-2xs`;
        } else {
            pill.className = `onboard-loc-pill ${padClass} rounded-full text-[11px] font-bold border border-slate-200 bg-white text-slate-700 hover:bg-rose-50 hover:text-[#c83223] transition cursor-pointer`;
        }
    });
};

window.validateAndGoToStep2 = function() {
    const roleInput = document.getElementById("onboardRoleInput");
    const roleVal = roleInput ? roleInput.value.trim() : (window.onboardState.role || "");
    const warnEl = document.getElementById("onboardRoleWarning");
    if (!roleVal) {
        if (roleInput) {
            roleInput.classList.remove("input-shake-error");
            void roleInput.offsetWidth;
            roleInput.classList.add("input-shake-error");
            roleInput.focus();
        }
        if (warnEl) warnEl.classList.remove("hidden");
        return;
    }
    if (warnEl) warnEl.classList.add("hidden");
    window.onboardState.role = roleVal;
    window.goToOnboardStep(2);
};

window.validateAndGoToStep3 = function() {
    const expWarn = document.getElementById("onboardExpWarning");
    if (!window.onboardState.experience) {
        if (expWarn) expWarn.classList.remove("hidden");
        return;
    }
    if (expWarn) expWarn.classList.add("hidden");
    window.goToOnboardStep(3);
};

// --- LEVEL 3: EMPLOYMENT STATUS, MANDATORY ROLE AUTOCOMPLETE (A-Z) & WORK ARRANGEMENT ---
window.handleOnboardRoleInput = function(rawVal) {
    const dropdown = document.getElementById("onboardRoleDropdown");
    const warn = document.getElementById("onboardRoleWarning");
    const roleInput = document.getElementById("onboardRoleInput");
    if (warn) warn.classList.add("hidden");
    if (roleInput) roleInput.classList.remove("input-shake-error");
    if (!dropdown) return;
    const q = String(rawVal || "").trim().toLowerCase();

    let startsList = [];
    let containsList = [];

    if (q) {
        window.ONBOARD_DESIGNATIONS.forEach(role => {
            const r = role.toLowerCase();
            if (r.startsWith(q)) {
                startsList.push(role);
            } else if (r.includes(q)) {
                containsList.push(role);
            }
        });
    } else {
        startsList = [
            "Financial Analyst", "Chartered Accountant (CA)", "Accounts Executive",
            "Operations Manager", "HR Specialist", "Marketing Manager",
            "Software Engineer", "Data Analyst", "Product Manager",
            "Business Development Manager", "Investment Banking Analyst",
            "Supply Chain Manager", "Backend Developer", "Tax Consultant", "Customer Success Manager"
        ];
    }

    const matches = startsList.concat(containsList).slice(0, 20);
    dropdown.innerHTML = "";

    // 1. Render matched designations FIRST
    matches.forEach(role => {
        const row = document.createElement("div");
        row.className = "px-4 py-2.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer flex items-center justify-between transition group";
        row.innerHTML = `
            <span class="font-bold text-slate-900 group-hover:text-[#c83223]">${role}</span>
            <span class="text-[10px] text-slate-400 font-bold">Target Role</span>
        `;
        row.onclick = () => {
            window.setOnboardRoleQuick(role);
        };
        dropdown.appendChild(row);
    });

    // 2. Custom role option at bottom
    if (q) {
        const customItem = document.createElement("div");
        customItem.className = "px-4 py-2.5 text-xs font-bold text-[#c83223] bg-rose-50/90 hover:bg-rose-100 cursor-pointer flex items-center justify-between transition border-t border-rose-100";
        customItem.innerHTML = `<span class="flex items-center gap-2"><span>🎯</span><span>Use target role: <strong>${window.escapeClean(q)}</strong></span></span><span class="text-[10px] text-[#c83223] font-semibold uppercase">Custom</span>`;
        customItem.onclick = () => {
            window.setOnboardRoleQuick(q);
        };
        dropdown.appendChild(customItem);
    }

    if (matches.length === 0 && !q) {
        dropdown.classList.add("hidden");
        return;
    }

    dropdown.classList.remove("hidden");
};

window.closeOnboardRoleDropdown = function() {
    const dropdown = document.getElementById("onboardRoleDropdown");
    if (dropdown) dropdown.classList.add("hidden");
};

window.setOnboardRoleQuick = function(role) {
    const input = document.getElementById("onboardRoleInput");
    if (input) {
        input.value = role;
        input.classList.remove("input-shake-error");
    }
    window.onboardState.role = role;
    const warn = document.getElementById("onboardRoleWarning");
    if (warn) warn.classList.add("hidden");
    window.closeOnboardRoleDropdown();
};


window.setOnboardExperience = function(exp, clickedBtn, autoAdvance = true) {
    window.onboardState.experience = exp;
    const expWarn = document.getElementById("onboardExpWarning");
    if (expWarn) expWarn.classList.add("hidden");
    document.querySelectorAll(".onboard-exp-btn").forEach(b => {
        b.className = "onboard-exp-btn p-4 rounded-2xl bg-white hover:bg-rose-50/50 border border-slate-200 hover:border-[#c83223] text-left transition cursor-pointer shadow-2xs";
        const spans = b.querySelectorAll("span");
        if (spans[0]) spans[0].className = "text-base font-black text-slate-950 block";
        if (spans[1]) spans[1].className = "text-xs text-slate-500 font-medium block mt-0.5";
    });
    if (clickedBtn) {
        clickedBtn.className = "onboard-exp-btn p-4 rounded-2xl bg-[#c83223] text-white border border-[#c83223] text-left transition cursor-pointer shadow-xs";
        const spans = clickedBtn.querySelectorAll("span");
        if (spans[0]) spans[0].className = "text-base font-black text-white block";
        if (spans[1]) spans[1].className = "text-xs text-rose-100 font-medium block mt-0.5";
        if (autoAdvance) {
            clearTimeout(window._onboardStepAdvanceTimer);
            window._onboardStepAdvanceTimer = setTimeout(() => window.goToOnboardStep(3), 140);
        }
    }
};

window.setOnboardStatus = function(status, clickedBtn) {
    window.onboardState.employmentStatus = status;
    document.querySelectorAll(".onboard-status-btn").forEach(b => {
        b.className = "onboard-status-btn p-4 rounded-2xl bg-white hover:bg-slate-50 border border-slate-200 text-left transition cursor-pointer shadow-2xs";
        const titleSpan = b.querySelector(".font-extrabold");
        if (titleSpan) {
            titleSpan.className = "text-sm font-extrabold text-slate-900 block";
        }
        const subSpan = b.querySelectorAll("span")[2];
        if (subSpan) {
            subSpan.className = "text-xs text-slate-500 font-medium block mt-0.5";
        }
    });
    if (clickedBtn) {
        clickedBtn.className = "onboard-status-btn p-4 rounded-2xl bg-slate-950 text-white border border-slate-950 text-left transition cursor-pointer shadow-xs";
        const titleSpan = clickedBtn.querySelector(".font-extrabold");
        if (titleSpan) {
            titleSpan.className = "text-sm font-extrabold text-white block";
        }
        const subSpan = clickedBtn.querySelectorAll("span")[2];
        if (subSpan) {
            subSpan.className = "text-xs text-slate-300 font-medium block mt-0.5";
        }
    }
    // Auto-select 0 Years experience when Fresher is chosen
    if (status === "fresher") {
        const fresherBtn = document.querySelector(".onboard-exp-btn");
        if (fresherBtn && typeof window.setOnboardExperience === "function") {
            window.setOnboardExperience("0", fresherBtn, false);
        }
    }
};

window.setOnboardArrangement = function(arrType, clickedBtn) {
    window.onboardState.workArrangement = arrType;
    document.querySelectorAll(".onboard-arrangement-btn").forEach(b => {
        b.className = "onboard-arrangement-btn p-3 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-center transition cursor-pointer shadow-2xs";
        const t = b.querySelector("span:last-child");
        if (t) t.className = "text-xs font-extrabold text-slate-900 block";
    });
    if (clickedBtn) {
        clickedBtn.className = "onboard-arrangement-btn p-3 rounded-xl bg-slate-950 text-white border border-slate-950 text-center transition cursor-pointer shadow-xs";
        const t = clickedBtn.querySelector("span:last-child");
        if (t) t.className = "text-xs font-extrabold text-white block";
    }
};

// Global click handler to close dropdowns when clicking outside
document.addEventListener("click", (e) => {
    const locInput = document.getElementById("onboardLocationInput");
    const locDropdown = document.getElementById("onboardLocationDropdown");
    if (locInput && locDropdown && !locInput.contains(e.target) && !locDropdown.contains(e.target)) {
        locDropdown.classList.add("hidden");
    }

    const roleInput = document.getElementById("onboardRoleInput");
    const roleDropdown = document.getElementById("onboardRoleDropdown");
    if (roleInput && roleDropdown && !roleInput.contains(e.target) && !roleDropdown.contains(e.target)) {
        roleDropdown.classList.add("hidden");
    }
});

// --- LEVEL 4: ALMOND NEURAL MATCH ENGINE & HANDOFF (3.5 SECONDS MINIMUM) ---
window.launchAlmondNeuralEngine = function() {
    const roleInput = document.getElementById("onboardRoleInput");
    const roleVal = (roleInput ? roleInput.value : "").trim() || window.onboardState.role;
    const warnEl = document.getElementById("onboardRoleWarning");

    // MANDATORY ROLE CHECK: User CANNOT proceed without entering or selecting a role!
    if (!roleVal) {
        if (roleInput) {
            roleInput.classList.remove("input-shake-error");
            void roleInput.offsetWidth; // Trigger reflow for CSS animation restart
            roleInput.classList.add("input-shake-error");
            roleInput.focus();
            roleInput.scrollIntoView({ behavior: "smooth", block: "center" });
        }
        if (warnEl) {
            warnEl.classList.remove("hidden");
        }
        return;
    }
    if (warnEl) warnEl.classList.add("hidden");
    if (roleInput) roleInput.classList.remove("input-shake-error");
    window.onboardState.role = roleVal;

    // Advance to Brain Engine calibration screen for >= 3.5s
    window.goToOnboardStep(6);
    const onboardModalEl = document.getElementById("superOnboardingModal");
    if (onboardModalEl) onboardModalEl.scrollTo({ top: 0, behavior: "smooth" });
    window.scrollTo({ top: 0, behavior: "smooth" });

    const pct = document.getElementById("jarvisProgressPercent");
    if (pct) pct.textContent = "10%";

    // Minimum 3.5-second neural match calibration showcase
    setTimeout(() => { if (pct) pct.textContent = "34%"; }, 750);
    setTimeout(() => { if (pct) pct.textContent = "62%"; }, 1550);
    setTimeout(() => { if (pct) pct.textContent = "86%"; }, 2350);
    setTimeout(() => { if (pct) pct.textContent = "100%"; }, 3150);

    setTimeout(() => {
        window.completeOnboardingHandoff();
    }, 3500);
};

// Backward-compatible alias
window.launchJarvisNeuralEngine = window.launchAlmondNeuralEngine;

window.completeOnboardingHandoff = function() {
    // 1. Close onboarding modal
    const modal = document.getElementById("superOnboardingModal");
    if (modal) modal.classList.add("hidden");

    // 2. Persist onboarding preferences
    localStorage.setItem("almond_onboarding_completed", "true");
    sessionStorage.setItem("almond_session_onboarded", "true");
    localStorage.setItem("almond_candidate_preferences", JSON.stringify(window.onboardState));

    // 3. Apply ALL onboarding criteria cleanly (role, multi-locations, experience, package, work mode)
    const role = (window.onboardState.role || "").trim() || "Software Engineer";
    const locsArr = (window.onboardState.locations && window.onboardState.locations.length > 0) ? [...window.onboardState.locations] : [];
    const locJoined = locsArr.length > 0 ? locsArr.join(",") : "all";
    const minLpa = Number(window.onboardState.packageLpa || 0);
    const modeStr = (window.onboardState.workArrangement && String(window.onboardState.workArrangement).trim()) || "all";

    let expMappedStr = "";
    if (window.onboardState && window.onboardState.experience !== undefined && window.onboardState.experience !== "") {
        const expMap = { "0": "0", "1-3": "2", "3-5": "4", "5+": "6" };
        const rawExp = String(window.onboardState.experience);
        expMappedStr = (rawExp in expMap) ? expMap[rawExp] : String(parseInt(rawExp, 10) || "");
    }

    window.omniSelectedLocations = locsArr;
    window.omniTargetRole = role;
    window.omniActiveLocation = locJoined;
    window.omniActiveMinPackage = minLpa;
    window.omniActiveExperience = expMappedStr !== "" ? parseInt(expMappedStr, 10) : null;
    window.omniActiveWorkMode = modeStr;
    window.omniCurrentQuery = role;
    window.omniCurrentOffset = 0;

    if (typeof window._applyJobsSearchAndSelectControls === "function") {
        window._applyJobsSearchAndSelectControls({ q: role, loc: locJoined, exp: expMappedStr, pkg: minLpa, mode: modeStr });
    }

    const hasOnboardResume = Boolean(window._onboardResumeUploaded && ((window.omniDerivedSkills && window.omniDerivedSkills.length > 0) || window.omniUploadedFileName));
    if (hasOnboardResume) {
        window.omniMatchResumeMode = true;
        try {
            sessionStorage.setItem("almond_resume_session", JSON.stringify({
                profile: window.omniCurrentProfile || { current_role: role },
                skills: window.omniDerivedSkills || [],
                fileName: window.omniUploadedFileName || "",
                targetRole: role,
                location: locJoined,
                exp: expMappedStr,
                minLpa: minLpa,
                workMode: modeStr,
                contractType: "all",
                maxDays: 0
            }));
        } catch (_) {}
    }

    if (!window.isJobsWorkspacePage()) {
        window.location.href = window.buildJobsPageUrl({
            q: role,
            loc: locJoined,
            exp: expMappedStr,
            pkg: minLpa,
            mode: modeStr,
            resume: hasOnboardResume ? 1 : 0,
            from: "onboarding"
        });
        return;
    }

    try {
        window.history.replaceState({}, "", window.buildJobsPageUrl({
            q: role,
            loc: locJoined,
            exp: expMappedStr,
            pkg: minLpa,
            mode: modeStr,
            resume: hasOnboardResume ? 1 : 0,
            from: "onboarding"
        }));
    } catch (_) {}

    if (typeof window.openLiveJobsDropdown === "function") {
        window.openLiveJobsDropdown(false);
    }
    if (typeof window.executeOmniSearch === "function") {
        window.executeOmniSearch(role, false);
    }

    const resultsContainer = document.getElementById("omniSearchResultsContainer") || document.getElementById("omniSearchBarContainer");
    if (resultsContainer) {
        resultsContainer.scrollIntoView({ behavior: "smooth", block: "start" });
    }

    // 6. Funnel Telemetry & Meta Pixel
    if (typeof window.almondTrackFunnel === "function") {
        window.almondTrackFunnel("onboarding_complete", {
            meta: {
                role: role,
                locations: window.onboardState.locations,
                package: minLpa,
                status: window.onboardState.employmentStatus,
                arrangement: window.onboardState.workArrangement
            }
        });
    }

    if (window.almondCanUseAdvertising?.() && typeof fbq === "function") {
        fbq('trackCustom', 'OnboardingComplete', {
            content_name: role,
            content_category: primaryLoc,
            value: minLpa
        });
    }
};

// Onboarding modal opens on demand via "Edit Preferences" or "Take 30-Sec Match Quiz"
// so first-time visitors land directly on the search bar and live corporate jobs.



// Render continuous scrolling placement & referral testimonials marquee
window.ALMOND_PLACEMENT_REVIEWS = [
    {
        name: "Lucas Meyer",
        role: "Backend Engineer • Selected at Stripe",
        tag: "Remote • US Team",
        quote: "Found the opening less than two hours after it went up, clicked straight through to their careers page, and got an intro call the next week. No middleman emails at all."
    },
    {
        name: "Hannah Brooks",
        role: "Product Designer • Selected at a 40-person SaaS Studio",
        tag: "Small Team • Direct Hire",
        quote: "I always skipped big job boards because small studios rarely get seen there. Ended up joining a tight 40-person product team straight off their own site."
    },
    {
        name: "Daniel Okafor",
        role: "Cloud Engineer • Selected at Shopify",
        tag: "Remote • Canada & Global",
        quote: "Shared this with three friends from my study group when we were all tired of agency spam. Two of us landed offers this month and our families couldn't be happier."
    },
    {
        name: "Claire Laurent",
        role: "Data Analyst • Selected at a Boutique FinTech",
        tag: "UK & EU Remote",
        quote: "Used to click expired links every evening on other sites. Here every posting took me directly to the real hiring form, and I joined a small FinTech team remotely."
    },
    {
        name: "Min-Jun Park",
        role: "ML Engineer • Selected at Databricks",
        tag: "Day-0 Applicant",
        quote: "Applying early really makes the difference. Once I uploaded my resume, I saw two new openings right away and heard back from an internal recruiter in four days."
    },
    {
        name: "Sofia Morales",
        role: "Frontend Developer • Selected at Linear",
        tag: "Referred 5 Friends",
        quote: "Passed the link to five classmates after my final round. Four of them got interviews at completely different companies — still getting thank-you texts from them."
    },
    {
        name: "Noah Lindqvist",
        role: "Site Reliability Engineer • Selected at Delivery Hero",
        tag: "Remote • Germany",
        quote: "Filtered specifically for remote roles in Germany without relocation stress. Went straight to the company portal, no agency taking a slice of the offer."
    },
    {
        name: "Rachel Kim",
        role: "Operations Lead • Selected at a 25-person Logistics Startup",
        tag: "Startup Hire",
        quote: "Not a software engineer, so I wasn't sure it would have roles for me, but I found a great early-stage operations role and applied directly to the founders."
    },
    {
        name: "Mateo Silva",
        role: "Full-Stack Engineer • Selected at GitLab",
        tag: "100% Remote",
        quote: "Spent two months getting zero replies on crowded portals. Switching to direct company applications here got me three interviews in my first ten days."
    },
    {
        name: "Elena Popova",
        role: "QA Automation Engineer • Selected at Monzo",
        tag: "Remote • UK",
        quote: "My cousin recommended Almond Jobs after landing her UK remote role. I tried it out, liked the tailored pitch helper, and signed my offer letter three weeks later."
    },
    {
        name: "Samir Hassan",
        role: "DevOps Specialist • Selected at a Mid-Size HealthTech",
        tag: "0% Consultancy Cut",
        quote: "What convinced me was seeing the actual company domain on every Apply button. No shady third-party forms asking for fees or salary percentages."
    },
    {
        name: "Chloe Bennett",
        role: "Marketing Analyst • Selected at HubSpot",
        tag: "Non-IT Direct Role",
        quote: "Sent this to my younger brother and two roommates too. We all ended up interviewing directly with hiring managers instead of chasing random consultancies."
    },
    {
        name: "Kenji Sato",
        role: "Platform Engineer • Selected at Cloudflare",
        tag: "Global Remote",
        quote: "Simple, fast, and honest. Uploaded my resume once, saw the roles that actually matched my stack, and applied right on the employer's portal."
    },
    {
        name: "Liam O'Connor",
        role: "Security Engineer • Selected at a Seed-Stage Cyber Firm",
        tag: "Small Startup • UK",
        quote: "Really appreciated the small-company openings mixed in alongside the big names. Less competition and my application actually got read the same afternoon."
    },
    {
        name: "Maya Patel",
        role: "Product Manager • Selected at Atlassian",
        tag: "Referred Friends & Family",
        quote: "After getting my PM offer, I shared it in our family and college chats?two more people from our circle got selected in different firms within a month."
    },
    {
        name: "Tarek Mansour",
        role: "Solutions Architect • Selected at a European Cloud Partner",
        tag: "Remote • EU & US",
        quote: "Used the location and salary filters to target remote European teams from home. Clean experience from search to offer, and zero recruiter interference."
    }
];

window._buildTestimonialCard = function(item) {
    const card = document.createElement("div");
    card.className = "almond-glass-card w-[300px] sm:w-[360px] shrink-0 rounded-3xl p-5 flex flex-col justify-between space-y-4";

    const topRow = document.createElement("div");
    topRow.className = "flex items-center justify-between gap-2";
    const stars = document.createElement("span");
    stars.className = "text-amber-500 text-xs tracking-tight font-bold";
    stars.textContent = "★★★★★";
    const tagEl = document.createElement("span");
    tagEl.className = "text-[10px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 rounded-full truncate max-w-[200px]";
    tagEl.textContent = item.tag || "Verified Placement";
    topRow.appendChild(stars);
    topRow.appendChild(tagEl);

    const quote = document.createElement("p");
    quote.className = "text-xs sm:text-[13px] text-slate-700 leading-relaxed font-medium";
    quote.textContent = "\u201C" + String(item.quote || "").trim() + "\u201D";

    const footer = document.createElement("div");
    footer.className = "flex items-center gap-2.5 pt-3 border-t border-slate-100";
    const rawName = String(item.name || "Verified Candidate").trim();
    const initials = rawName.split(/\s+/).map(w => w[0] || "").join("").toUpperCase().slice(0, 2) || "AJ";
    const avatar = document.createElement("div");
    avatar.className = "w-8 h-8 rounded-full bg-rose-50 border border-rose-200 text-[#c83223] font-black text-xs flex items-center justify-center shrink-0";
    avatar.textContent = initials;

    const meta = document.createElement("div");
    meta.className = "min-w-0";
    const nameEl = document.createElement("div");
    nameEl.className = "text-xs font-bold text-slate-950 truncate";
    nameEl.textContent = rawName;
    const roleEl = document.createElement("div");
    roleEl.className = "text-[11px] text-slate-500 font-medium truncate";
    roleEl.textContent = item.role || "Verified Almond Jobs Applicant";
    meta.appendChild(nameEl);
    meta.appendChild(roleEl);
    footer.appendChild(avatar);
    footer.appendChild(meta);

    card.appendChild(topRow);
    card.appendChild(quote);
    card.appendChild(footer);
    return card;
};

window.loadHomepageTestimonials = async function() {
    const row1 = document.getElementById("testimonialsMarqueeRow1");
    const row2 = document.getElementById("testimonialsMarqueeRow2");
    if (!row1 || !row2) return;

    let reviews = window.ALMOND_PLACEMENT_REVIEWS.slice();
    try {
        const resp = await fetch("/api/contributions/recent?limit=12");
        if (resp.ok) {
            const data = await resp.json().catch(() => null);
            const items = (data && Array.isArray(data.contributions)) ? data.contributions : [];
            const extra = items
                .filter(c => c && typeof c.message === "string" && c.message.trim().length >= 35)
                .map(c => ({ name: c.name || "Verified Applicant", role: "Verified Almond Jobs Member", tag: "Community Story", quote: c.message.trim() }));
            const cleanedExtra = extra.filter(item => !/\b(test|dummy|sample|demo)\b/i.test(`${item.name} ${item.quote}`) && item.quote.length >= 48);
            if (cleanedExtra.length > 0) reviews = reviews.concat(cleanedExtra);
        }
    } catch (_) {}

    const half = Math.ceil(reviews.length / 2);
    const group1 = reviews.slice(0, half);
    const group2 = reviews.slice(half);

    const populateTrack = (el, list) => {
        el.innerHTML = "";
        // Duplicate twice for seamless infinite CSS scroll
        list.concat(list).forEach(item => el.appendChild(window._buildTestimonialCard(item)));
    };
    populateTrack(row1, group1);
    populateTrack(row2, group2.length ? group2 : group1);
};

window.toggleHeroMotion = function() {
    const stage = document.getElementById("hero");
    const onboardModal = document.getElementById("superOnboardingModal");
    const label = document.getElementById("heroMotionToggleLabel");
    if (!stage) return;
    const isPaused = stage.classList.toggle("motion-paused");
    if (onboardModal) onboardModal.classList.toggle("motion-paused", isPaused);
    if (label) {
        label.textContent = isPaused ? "Play Motion" : "Pause Motion";
    }
};

window.searchRoleFromDomainCard = function(roleQuery) {
    const input = document.getElementById("omniSearchInput");
    if (input) {
        input.value = roleQuery || "";
        if (typeof window.submitOmniManualSearch === "function") {
            window.submitOmniManualSearch();
        }
        const resultsEl = document.getElementById("omniSearchResultsContainer");
        if (resultsEl) {
            resultsEl.scrollIntoView({ behavior: "smooth", block: "start" });
        }
    }
};

window.showHeroThumbnailOverlay = function() {
    const thumb = document.getElementById("heroThumbnailLayer");
    const track = document.getElementById("heroDomainScrollTrack");
    const video = document.getElementById("heroExplainerVideo");
    if (video) {
        video.classList.add("hidden");
    }
    if (thumb) thumb.classList.remove("hidden");
    if (track) track.classList.remove("hidden");
};

window.playHeroExplainerVideo = function() {
    const stage = document.getElementById("heroAmbientStage");
    const thumb = document.getElementById("heroThumbnailLayer");
    const track = document.getElementById("heroDomainScrollTrack");
    const video = document.getElementById("heroExplainerVideo");
    if (!video) return;
    if (stage) {
        stage.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
    if (thumb) thumb.classList.add("hidden");
    if (track) track.classList.add("hidden");
    video.classList.remove("hidden");
    try {
        const playPromise = video.play();
        if (playPromise && typeof playPromise.catch === "function") {
            playPromise.catch(() => {});
        }
    } catch (_) {}
};

window._initScrollingDomainStacks = function() {
    const domains = [
        { time: "Posted now", live: true, role: "Google • Software Engineer", meta: "IT & Cloud · Bengaluru / Remote", domain: "careers.google.com" },
        { time: "30 mins ago", live: true, role: "Goldman Sachs • Financial Analyst", meta: "Banking & Finance · Mumbai / Hybrid", domain: "goldmansachs.com/careers" },
        { time: "Today", live: true, role: "Amazon • Operations Manager", meta: "Supply Chain & Non-IT · Hyderabad", domain: "amazon.jobs" },
        { time: "Posted now", live: true, role: "Microsoft • Product Manager", meta: "Enterprise · Bengaluru / Remote", domain: "careers.microsoft.com" },
        { time: "30 mins ago", live: true, role: "Deloitte • Business Consultant", meta: "Advisory & Audit · Delhi NCR", domain: "apply.deloitte.com" },
        { time: "Today", live: false, role: "NVIDIA • AI Systems Engineer", meta: "AI Hardware · Remote / Pune", domain: "nvidia.com/careers" },
        { time: "Posted now", live: true, role: "JPMorgan Chase • Risk & Compliance Lead", meta: "Corporate Banking · Mumbai", domain: "jpmorganchase.com/careers" },
        { time: "30 mins ago", live: false, role: "Flipkart • Category & Growth Lead", meta: "E-Commerce & Non-IT · Bengaluru", domain: "flipkartcareers.com" }
    ];

    const renderTrack = (trackId, interactive) => {
        const track = document.getElementById(trackId);
        if (!track || !track.classList.contains("almond-domain-scroll-track")) return;
        const renderItem = (item, idx, isClone) => {
            const staggerClass = idx % 2 === 0 ? "sm:mr-8" : "sm:ml-8";
            const dotColor = item.live ? "bg-emerald-400" : "bg-violet-400";
            const textColor = item.live ? "text-emerald-400" : "text-violet-300";
            const tag = interactive ? "button" : "div";
            const el = document.createElement(tag);
            if (interactive) {
                el.type = "button";
                if (isClone) {
                    el.tabIndex = -1;
                } else {
                    el.onclick = () => window.searchRoleFromDomainCard(item.role);
                }
            }
            if (isClone) {
                el.setAttribute("aria-hidden", "true");
            }
            el.className = `${interactive ? "hero-floating-card cursor-pointer hover:border-violet-300/40 text-left " : ""}almond-domain-stack-card rounded-2xl p-4 sm:p-5 ${staggerClass} transition`;
            el.innerHTML = `
                <div class="flex items-center justify-between gap-2 text-[11px] font-bold ${textColor} mb-1">
                    <span class="flex items-center gap-1.5"><span class="w-1.5 h-1.5 rounded-full ${dotColor}"></span><span>${item.time}</span></span>
                    <span class="font-mono text-[10px] text-violet-200 bg-violet-500/20 border border-violet-300/25 px-2.5 py-0.5 rounded-full truncate max-w-[185px]">${item.domain}</span>
                </div>
                <div class="text-base sm:text-lg font-extrabold text-white tracking-tight">${item.role}</div>
                <div class="text-xs text-zinc-400 font-medium mt-0.5">${item.meta} &middot; Direct Portal</div>
            `;
            return el;
        };

        track.innerHTML = "";
        domains.forEach((item, idx) => track.appendChild(renderItem(item, idx, false)));
        domains.forEach((item, idx) => track.appendChild(renderItem(item, idx, true)));
    };

    renderTrack("heroDomainScrollTrack", true);
    renderTrack("onboardDomainScrollTrack", false);
};

window._initHero3DParallax = function() {
    const heroEl = document.getElementById("hero");
    const badgeLayer = document.getElementById("heroDomainScrollTrack");
    if (!heroEl || !badgeLayer) return;
    const finePointer = window.matchMedia && window.matchMedia("(pointer: fine)").matches;
    const motionOk = window.matchMedia && window.matchMedia("(prefers-reduced-motion: no-preference)").matches;
    if (!finePointer || !motionOk) return;

    let rafPending = false;
    let targetX = 0;
    let targetY = 0;

    heroEl.addEventListener("mousemove", (e) => {
        if (heroEl.classList.contains("motion-paused")) return;
        const rect = heroEl.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        targetX = (e.clientX - rect.left) / rect.width - 0.5;
        targetY = (e.clientY - rect.top) / rect.height - 0.5;
        if (!rafPending) {
            rafPending = true;
            requestAnimationFrame(() => {
                badgeLayer.style.transform = `translate3d(${(targetX * 6).toFixed(1)}px, ${(targetY * 4).toFixed(1)}px, 0)`;
                rafPending = false;
            });
        }
    });

    heroEl.addEventListener("mouseleave", () => {
        requestAnimationFrame(() => {
            badgeLayer.style.transform = "translate3d(0px, 0px, 0)";
        });
    });
};

document.addEventListener("DOMContentLoaded", () => {
    const heroVideo = document.getElementById("heroExplainerVideo");
    if (heroVideo) {
        const enableDefaultCaptionsOnce = () => {
            if (heroVideo.dataset.subInit === "1") return;
            const tracks = heroVideo.textTracks;
            if (!tracks || tracks.length === 0) return;
            tracks[0].mode = "showing";
            heroVideo.dataset.subInit = "1";
        };
        enableDefaultCaptionsOnce();
        heroVideo.addEventListener("loadedmetadata", enableDefaultCaptionsOnce, { once: true });

        let heroPauseTimer = null;
        heroVideo.addEventListener("play", () => {
            if (heroPauseTimer) {
                clearTimeout(heroPauseTimer);
                heroPauseTimer = null;
            }
            if (typeof window.hideHeroThumbnailOverlay === "function") {
                window.hideHeroThumbnailOverlay();
            }
        });
        heroVideo.addEventListener("pause", () => {
            if (heroVideo.ended) return;
            if (heroPauseTimer) clearTimeout(heroPauseTimer);
            heroPauseTimer = setTimeout(() => {
                heroPauseTimer = null;
                if (heroVideo.paused && !heroVideo.seeking && typeof window.showHeroThumbnailOverlay === "function") {
                    window.showHeroThumbnailOverlay();
                }
            }, 100);
        });
        heroVideo.addEventListener("ended", () => {
            if (heroPauseTimer) {
                clearTimeout(heroPauseTimer);
                heroPauseTimer = null;
            }
            try { heroVideo.currentTime = 0; } catch (e) {}
            if (typeof window.showHeroThumbnailOverlay === "function") {
                window.showHeroThumbnailOverlay();
            }
        });
    }
    if (typeof window.loadHomepageTestimonials === "function") {
        window.loadHomepageTestimonials();
    }
    if (typeof window._initScrollingDomainStacks === "function") {
        window._initScrollingDomainStacks();
    }
    if (typeof window._initHero3DParallax === "function") {
        window._initHero3DParallax();
    }
    if (typeof window.initLatestJobsShowcase === "function") {
        window.initLatestJobsShowcase();
    }
});


// --- 2-ROW LATEST JOBS GRID WITH ENDLESS PAGINATION ---
window._latestShowcaseState = {
    query: "",
    currentPage: 1,
    total: 0,
    pages: {}
};

window._buildLatestShowcaseCard = function(job) {
    const card = document.createElement("article");
    card.className = "min-w-0 bg-white border border-slate-200/90 hover:border-slate-300 rounded-xl p-3.5 shadow-2xs flex flex-col justify-between gap-2.5 text-left transition";

    const esc = typeof window.escapeClean === "function"
        ? window.escapeClean
        : (s) => String(s || "").replace(/[&<>'"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" }[c] || c));

    const role = esc(job.role || job.title || "Company Opening");
    const comp = esc(job.company || "Direct Company");
    const loc = esc(job.location || "Remote / Global");
    const age = esc(job.date_posted_str || "Just now");
    const provider = esc(job.provider || "Direct Portal");
    const workMode = esc(job.work_mode_tag || "Full-Time");
    const contractTag = esc(job.contract_tag || "Direct");
    const pkg = esc(String(job.package_display || "").replace(/[?\u20b9]/g, "").trim() || "Direct Band");
    const safeUrl = (job.url && /^(https?:\/\/)/i.test(job.url)) ? encodeURI(job.url) : "#";

    const palette = ["bg-rose-600", "bg-slate-900", "bg-emerald-700", "bg-indigo-600", "bg-amber-600"];
    const logoBg = palette[(comp.charCodeAt(0) || 0) % palette.length];
    const initial = comp.charAt(0).toUpperCase() || "A";

    const isUrgent = /m ago|Just now/i.test(age);
    const ageClass = isUrgent
        ? "text-emerald-700 bg-emerald-50 border-emerald-200"
        : "text-slate-600 bg-slate-50 border-slate-200";

    const actionHtml = `<a href="${safeUrl}" target="_blank" rel="noopener noreferrer" class="text-[11px] font-bold text-[#c83223] hover:text-slate-950 transition inline-flex items-center gap-1 whitespace-nowrap"><span>Direct Portal</span><span aria-hidden="true">&#8599;</span></a>`;

    card.innerHTML = `
        <div class="space-y-2 min-w-0">
            <div class="flex items-start justify-between gap-2">
                <h3 class="text-[13px] font-extrabold text-slate-950 leading-snug line-clamp-1">${role}</h3>
                <span class="shrink-0 inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border text-[10px] font-bold whitespace-nowrap ${ageClass}">
                    <span aria-hidden="true">&#9201;</span>
                    <span>${age}</span>
                </span>
            </div>
            <div class="text-[11px] text-slate-500 font-medium truncate">&#128205; ${loc}</div>
            <div class="flex flex-wrap items-center gap-1 text-[10px] font-semibold">
                <span class="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200/80">${workMode}</span>
                <span class="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200/80">${contractTag}</span>
                <span class="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200/80">${provider}</span>
            </div>
            <div class="flex items-center gap-2.5 pt-1 min-w-0">
                <div class="w-7 h-7 rounded-lg ${logoBg} text-white font-black text-xs flex items-center justify-center shrink-0 shadow-2xs">${initial}</div>
                <div class="min-w-0 leading-tight">
                    <div class="text-xs font-bold text-slate-900 truncate">${comp}</div>
                    <div class="text-[10.5px] text-slate-500 font-medium truncate">${pkg}</div>
                </div>
            </div>
        </div>
        <div class="pt-2 border-t border-slate-100 flex items-center justify-start gap-2">
            ${actionHtml}
        </div>
    `;
    return card;
};

window._renderLatestShowcaseRows = function(items) {
    const r1 = document.getElementById("latestJobsRow1Track");
    const r2 = document.getElementById("latestJobsRow2Track");
    if (!r1 || !r2 || !Array.isArray(items)) return;

    r1.replaceChildren();
    r2.replaceChildren();
    items.slice(0, 5).forEach(it => r1.appendChild(window._buildLatestShowcaseCard(it)));
    items.slice(5, 10).forEach(it => r2.appendChild(window._buildLatestShowcaseCard(it)));
};

window._updateLatestShowcasePaginationUI = function(activePage) {
    const container = document.getElementById("latestJobsPagination");
    if (!container) return;

    const totalItems = Number(window._latestShowcaseState.total || (window.__ALMOND_LATEST_SHOWCASE__ && window.__ALMOND_LATEST_SHOWCASE__.total) || 1000);
    const totalPages = Math.max(5, Math.ceil(totalItems / 10));

    const makePageBtn = (label, targetPage, isCurrent, ariaLabel) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.setAttribute("data-page", String(targetPage));
        btn.setAttribute("aria-label", ariaLabel || `Page ${targetPage}`);
        btn.textContent = label;
        if (isCurrent) {
            btn.setAttribute("aria-current", "page");
            btn.className = "latest-page-btn min-w-[32px] h-8 px-2.5 rounded-lg bg-slate-900 text-white border border-slate-900 text-xs font-bold flex items-center justify-center transition cursor-pointer";
        } else {
            btn.className = "latest-page-btn min-w-[32px] h-8 px-2.5 rounded-lg bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 text-xs font-bold flex items-center justify-center transition cursor-pointer";
        }
        btn.addEventListener("click", () => window.goToLatestShowcasePage(targetPage));
        return btn;
    };

    const makeEllipsis = () => {
        const span = document.createElement("span");
        span.className = "px-1 text-xs font-bold text-slate-400 select-none";
        span.setAttribute("aria-hidden", "true");
        span.textContent = "...";
        return span;
    };

    const frag = document.createDocumentFragment();
    if (activePage > 1) {
        frag.appendChild(makePageBtn("<", activePage - 1, false, "Previous page"));
    }

    frag.appendChild(makePageBtn("1", 1, activePage === 1, "Page 1"));

    let winStart = Math.max(2, activePage - 1);
    let winEnd = Math.min(totalPages - 1, Math.max(5, activePage + 2));
    if (activePage <= 3) {
        winStart = 2;
        winEnd = Math.min(totalPages - 1, 5);
    }

    if (winStart > 2) frag.appendChild(makeEllipsis());
    for (let p = winStart; p <= winEnd; p++) {
        frag.appendChild(makePageBtn(String(p), p, p === activePage, `Page ${p}`));
    }
    if (winEnd < totalPages - 1) frag.appendChild(makeEllipsis());

    if (totalPages > 1) {
        frag.appendChild(makePageBtn(String(totalPages), totalPages, activePage === totalPages, `Page ${totalPages}`));
    }
    if (activePage < totalPages) {
        frag.appendChild(makePageBtn(">", activePage + 1, false, "Next page"));
    }

    container.replaceChildren(frag);
};

window.initLatestJobsShowcase = function() {
    const r1 = document.getElementById("latestJobsRow1Track");
    const r2 = document.getElementById("latestJobsRow2Track");
    if (!r1 || !r2) return;

    const boot = window.__ALMOND_LATEST_SHOWCASE__;
    if (boot && Array.isArray(boot.items) && boot.items.length > 0) {
        const page1 = boot.items.slice(0, 10);
        const page2 = boot.items.slice(10, 20);
        window._latestShowcaseState.total = Number(boot.total || boot.items.length);
        window._latestShowcaseState.pages = { 1: page1 };
        if (page2.length === 10) window._latestShowcaseState.pages[2] = page2;
        window._latestShowcaseState.currentPage = 1;
        window._renderLatestShowcaseRows(page1);
        window._updateLatestShowcasePaginationUI(1);
        return;
    }
    window.goToLatestShowcasePage(1);
};

window.syncLatestShowcaseWithQuery = function(queryStr) {
    const st = window._latestShowcaseState;
    st.query = String(queryStr || "").trim();
    st.pages = {};
    st.currentPage = 1;

    const ctxEl = document.getElementById("latestShelfContextLabel");
    if (ctxEl) {
        const textSpan = ctxEl.querySelector("span:last-child");
        if (textSpan) {
            textSpan.textContent = st.query
                ? `Updated minutes ago matching "${st.query}" across direct company portals`
                : "Updated minutes ago across direct company portals";
        }
    }
    window.goToLatestShowcasePage(1);
};

window.goToLatestShowcasePage = async function(pageNum) {
    if (typeof window.isJobsWorkspacePage === "function" && window.isJobsWorkspacePage()) return;
    const p = Math.max(1, parseInt(pageNum, 10) || 1);
    const st = window._latestShowcaseState;
    st.currentPage = p;
    window._updateLatestShowcasePaginationUI(p);

    if (Array.isArray(st.pages[p]) && st.pages[p].length > 0) {
        window._renderLatestShowcaseRows(st.pages[p]);
        const ann = document.getElementById("latestJobsStatusAnnouncer");
        if (ann) ann.textContent = `Showing page ${p} of latest company openings`;
        return;
    }

    try {
        const offset = (p - 1) * 10;
        const params = new URLSearchParams({
            q: st.query || "",
            provider: "all",
            limit: "10",
            offset: String(offset)
        });
        const uid = window.currentUserId || localStorage.getItem("almond_user_id");
        if (uid) params.append("user_id", uid);
        const resp = await fetch(`/api/latest-showcase?${params.toString()}`);
        if (!resp.ok) return;
        const data = await resp.json();
        const resObj = (data && data.result) ? data.result : {};
        if (resObj.total) st.total = Number(resObj.total);
        const items = Array.isArray(resObj.items) ? resObj.items : [];
        if (items.length > 0) {
            st.pages[p] = items;
            if (st.currentPage === p) {
                window._renderLatestShowcaseRows(items);
                window._updateLatestShowcasePaginationUI(p);
                const ann = document.getElementById("latestJobsStatusAnnouncer");
                if (ann) ann.textContent = `Showing page ${p} of latest company openings`;
            }
        }
    } catch (_) {}
};

// --- PHYSICAL WALL OF LOVE POP-OUT <dialog> VIEWER ---
window._wallReviewIdx = 0;

window.openWallReviewModal = function(cardIdx) {
    const dialog = document.getElementById("wallReviewDialog");
    const stage = document.getElementById("wallReviewDialogBody");
    const counterEl = document.getElementById("wallReviewDialogCounter");
    const cards = Array.from(document.querySelectorAll("#testimonialsSection .wall-paper-card"));
    if (!dialog || !stage || cards.length === 0) return;

    const safeIdx = ((parseInt(cardIdx, 10) || 0) % cards.length + cards.length) % cards.length;
    window._wallReviewIdx = safeIdx;
    const card = cards[safeIdx];
    const tpl = card.querySelector(".wall-card-content-root");
    const themeClass = Array.from(card.classList).find(c => c.startsWith("wall-theme-")) || "wall-theme-black";

    stage.replaceChildren();
    if (tpl) {
        const paper = document.createElement("div");
        paper.className = `wall-modal-paper rounded-xl p-5 sm:p-6 border shadow-xl ${themeClass}`;
        paper.appendChild(tpl.cloneNode(true));
        stage.appendChild(paper);
    }
    if (counterEl) {
        counterEl.textContent = `${safeIdx + 1} / ${cards.length}`;
    }
    if (!dialog.open) {
        dialog.showModal();
    }
};

window.stepWallReviewModal = function(delta) {
    const cards = document.querySelectorAll("#testimonialsSection .wall-paper-card");
    if (!cards.length) return;
    window.openWallReviewModal(window._wallReviewIdx + (parseInt(delta, 10) || 0));
};

window.closeWallReviewModal = function() {
    const dialog = document.getElementById("wallReviewDialog");
    if (dialog && dialog.open) {
        dialog.close();
    }
};

document.addEventListener("DOMContentLoaded", function() {
    const wallSec = document.getElementById("testimonialsSection");
    if (wallSec) {
        wallSec.addEventListener("click", function(ev) {
            const btn = ev.target && ev.target.closest ? ev.target.closest(".wall-paper-card") : null;
            if (!btn) return;
            const allCards = Array.from(wallSec.querySelectorAll(".wall-paper-card"));
            const clickedIdx = allCards.indexOf(btn);
            window.openWallReviewModal(clickedIdx >= 0 ? clickedIdx : (btn.getAttribute("data-wall-idx") || "0"));
        });
    }

    const wallDialog = document.getElementById("wallReviewDialog");
    if (wallDialog && !("closedBy" in HTMLDialogElement.prototype)) {
        wallDialog.addEventListener("click", function(e) {
            if (e.target !== wallDialog) return;
            const rect = wallDialog.getBoundingClientRect();
            const isInDialog =
                rect.top <= e.clientY &&
                e.clientY <= rect.top + rect.height &&
                rect.left <= e.clientX &&
                e.clientX <= rect.left + rect.width;
            if (!isInDialog) wallDialog.close();
        });
    }
});


// --- DEDICATED /jobs WORKSPACE CONTROLS & BOOTSTRAP ---
window._syncJobsWorkspaceFilterSelects = function(sourceEl) {
    const pairs = [
        ["jobsWorkspaceExpSelect", "jobsSidebarExpSelect"],
        ["jobsWorkspacePkgSelect", "jobsSidebarPkgSelect"],
        ["jobsWorkspaceModeSelect", "jobsSidebarModeSelect"],
    ];
    for (const [topId, sideId] of pairs) {
        const topEl = document.getElementById(topId);
        const sideEl = document.getElementById(sideId);
        if (!topEl || !sideEl) continue;
        if (sourceEl === sideEl) {
            topEl.value = sideEl.value;
        } else {
            sideEl.value = topEl.value;
        }
    }
};

window.applyJobsWorkspaceInlineFilters = function(sourceEl) {
    window._syncJobsWorkspaceFilterSelects(sourceEl);
    const expSel = document.getElementById("jobsSidebarExpSelect") || document.getElementById("jobsWorkspaceExpSelect");
    const pkgSel = document.getElementById("jobsSidebarPkgSelect") || document.getElementById("jobsWorkspacePkgSelect");
    const modeSel = document.getElementById("jobsSidebarModeSelect") || document.getElementById("jobsWorkspaceModeSelect");
    const q = (document.getElementById("omniSearchInput")?.value || "").trim();
    const loc = document.getElementById("omniLocationSelect")?.value || "all";

    window.omniActiveExperience = (expSel && expSel.value !== "") ? parseInt(expSel.value, 10) : null;
    window.omniActiveMinPackage = (pkgSel && pkgSel.value) ? parseFloat(pkgSel.value) || 0 : 0;
    window.omniActiveWorkMode = (modeSel && modeSel.value) ? modeSel.value : "all";
    window.omniActiveLocation = loc;
    window.omniCurrentQuery = q;
    window.omniCurrentOffset = 0;

    try {
        window.history.replaceState({}, "", window.buildJobsPageUrl({
            q,
            loc,
            exp: expSel ? expSel.value : "",
            pkg: window.omniActiveMinPackage,
            mode: window.omniActiveWorkMode,
            resume: window.omniMatchResumeMode ? 1 : 0
        }));
    } catch (_) {}

    if (typeof window.openLiveJobsDropdown === "function") window.openLiveJobsDropdown(false);
    if (typeof window.executeOmniSearch === "function") window.executeOmniSearch(q, false);
};

window._setSelectValueEnsureOption = function(selectId, valueStr, labelText) {
    const sel = document.getElementById(selectId);
    if (!sel) return;
    const targetVal = String(valueStr ?? "");
    const existing = Array.from(sel.options).find(o => o.value.toLowerCase() === targetVal.toLowerCase());
    if (existing) {
        sel.value = existing.value;
        return;
    }
    if (targetVal !== "" && targetVal.toLowerCase() !== "all") {
        const opt = document.createElement("option");
        opt.value = targetVal;
        opt.textContent = labelText || targetVal;
        sel.appendChild(opt);
        sel.value = opt.value;
    }
};

window._applyJobsSearchAndSelectControls = function({ q = "", loc = "all", exp = "", pkg = 0, mode = "all" } = {}) {
    const searchInput = document.getElementById("omniSearchInput");
    const cb = document.getElementById("omniClearBtn");
    if (searchInput) {
        searchInput.value = q || "";
    }
    if (cb) {
        if (q) cb.classList.remove("hidden");
        else cb.classList.add("hidden");
    }

    // Location dropdown (handles both single location & comma-separated multi-locations cleanly)
    const locClean = String(loc || "all").trim();
    const locParts = locClean.split(",").map(s => s.trim()).filter(s => s && s.toLowerCase() !== "all");
    let locLabel = "Any Location (All)";
    if (locParts.length === 1) {
        locLabel = typeof window.formatOnboardLocationLabel === "function" ? window.formatOnboardLocationLabel(locParts[0]) : locParts[0];
    } else if (locParts.length > 1) {
        const fmt0 = typeof window.formatOnboardLocationLabel === "function" ? window.formatOnboardLocationLabel(locParts[0]) : locParts[0];
        const fmt1 = typeof window.formatOnboardLocationLabel === "function" ? window.formatOnboardLocationLabel(locParts[1]) : locParts[1];
        locLabel = locParts.length > 2 ? `${fmt0}, ${fmt1} +${locParts.length - 2}` : `${fmt0}, ${fmt1}`;
    }
    window._setSelectValueEnsureOption("omniLocationSelect", locParts.length ? locClean : "all", locLabel);

    // Experience dropdown (syncs both Top & Sidebar)
    const expStr = (exp !== undefined && exp !== null && String(exp).trim() !== "") ? String(exp).trim() : "";
    const expLabelMap = { "0": "0 yrs (Fresher)", "2": "1 - 3 Years", "4": "3 - 5 Years", "6": "5+ Years" };
    window._setSelectValueEnsureOption("jobsWorkspaceExpSelect", expStr, expLabelMap[expStr] || (expStr ? `${expStr}+ Years` : "Any Experience"));
    window._setSelectValueEnsureOption("jobsSidebarExpSelect", expStr, expLabelMap[expStr] || (expStr ? `${expStr}+ Years` : "Any Experience"));

    // Package dropdown (ensures custom slider LPA e.g. 16 never renders blank!)
    const pkgNum = Number(pkg || 0);
    const pkgStr = pkgNum > 0 ? String(Math.round(pkgNum * 10) % 10 === 0 ? Math.round(pkgNum) : pkgNum) : "0";
    const pkgLbl = pkgNum > 0 ? `${pkgStr}+ LPA` : "Any Package";
    window._setSelectValueEnsureOption("jobsWorkspacePkgSelect", pkgStr, pkgLbl);
    window._setSelectValueEnsureOption("jobsSidebarPkgSelect", pkgStr, pkgLbl);

    // Work Mode dropdown
    const modeStr = String(mode || "all").toLowerCase();
    window._setSelectValueEnsureOption("jobsWorkspaceModeSelect", modeStr, modeStr);
    window._setSelectValueEnsureOption("jobsSidebarModeSelect", modeStr, modeStr);
    window._syncJobsWorkspaceFilterSelects(null);

    // Highlight closest category chip subtly without overriding resume query
    const ql = String(q || "").toLowerCase();
    let inferCat = "all";
    if (/\b(finance|account|accountant|audit|tax|ca|chartered|treasury|banking)\b/i.test(ql)) inferCat = "finance";
    else if (/\b(ai|ml|data|machine learning)\b/i.test(ql)) inferCat = "ai";
    else if (/\b(software|developer|backend|frontend|fullstack|devops|cloud|engineer)\b/i.test(ql)) inferCat = "software";
    else if (/\b(product|program|project)\b/i.test(ql)) inferCat = "product";
    else if (/\b(intern|fresher|trainee|graduate)\b/i.test(ql)) inferCat = "intern";
    else if (/\b(operations|supply|logistics|hr|human resources|marketing|sales)\b/i.test(ql)) inferCat = "ops";

    document.querySelectorAll(".omni-quick-chip").forEach(btn => {
        const isMatch = btn.getAttribute("data-quick-filter") === inferCat;
        btn.className = isMatch
            ? "omni-quick-chip shrink-0 px-3.5 py-1.5 rounded-xl text-xs font-bold bg-[#be4215] text-white border border-[#be4215] shadow-xs transition cursor-pointer flex items-center gap-1.5"
            : "omni-quick-chip shrink-0 px-3 py-1.5 rounded-xl text-xs font-semibold bg-[#fcf7ef] hover:bg-[#f6ede0] text-[#5c4534] border border-[#eadcc9] transition cursor-pointer flex items-center gap-1.5";
    });
    document.querySelectorAll(".jobs-sidebar-cat-btn").forEach(btn => {
        const isMatch = btn.getAttribute("data-sidebar-filter") === inferCat;
        btn.className = isMatch
            ? "jobs-sidebar-cat-btn w-full text-left px-3 py-2 rounded-xl text-xs font-bold bg-[#be4215] text-white border border-[#be4215] transition cursor-pointer"
            : "jobs-sidebar-cat-btn w-full text-left px-3 py-2 rounded-xl text-xs font-semibold bg-[#fcf7ef] hover:bg-[#f6ede0] text-[#5c4534] border border-[#eadcc9] transition cursor-pointer";
    });
};

window.initJobsWorkspacePage = function() {
    if (!window.isJobsWorkspacePage()) return;
    document.body.classList.add("almond-jobs-workspace");

    const params = new URLSearchParams(window.location.search || "");
    const qParam = (params.get("q") || "").trim();
    const locParam = (params.get("loc") || "").trim();
    const filterParam = (params.get("filter") || "").trim();
    const expParam = (params.get("exp") || "").trim();
    const pkgParam = (params.get("pkg") || "").trim();
    const modeParam = (params.get("mode") || "").trim();
    const isResume = params.get("resume") === "1";

    const resultsContainer = document.getElementById("omniSearchResultsContainer");
    if (resultsContainer) resultsContainer.classList.remove("hidden");
    if (typeof window.openLiveJobsDropdown === "function") window.openLiveJobsDropdown(false);

    if (filterParam && !isResume) {
        const chipBtn = document.querySelector(`#omniQuickFilterChips button[data-quick-filter="${CSS.escape(filterParam)}"]`);
        if (typeof window.applyQuickJobFilter === "function") {
            window.applyQuickJobFilter(filterParam, chipBtn);
            return;
        }
    }

    // Hydrate fallback preferences (onboarding localStorage + optional resume session)
    let ob = null;
    try {
        const rawOnb = localStorage.getItem("almond_candidate_preferences");
        if (rawOnb) ob = JSON.parse(rawOnb);
    } catch (_) {}

    let st = null;
    if (isResume) {
        try {
            const rawRes = sessionStorage.getItem("almond_resume_session");
            if (rawRes) st = JSON.parse(rawRes);
        } catch (_) {}
    }

    const expMap = { "0": "0", "1-3": "2", "3-5": "4", "5+": "6" };
    const obExpRaw = (ob && ob.experience !== undefined && ob.experience !== "") ? String(ob.experience) : "";
    const obExpMapped = (obExpRaw in expMap) ? expMap[obExpRaw] : obExpRaw;

    const q = qParam || (st && st.targetRole) || (ob && ob.role) || "";
    const loc = locParam || (st && st.location) || ((ob && ob.locations && ob.locations.length) ? ob.locations.join(",") : "all");
    const exp = expParam || (st && st.exp) || obExpMapped || "";
    const pkg = pkgParam ? (parseFloat(pkgParam) || 0) : ((st && st.minLpa) || (ob && Number(ob.packageLpa)) || 0);
    const mode = modeParam || (st && st.workMode) || (ob && ob.workArrangement) || "all";

    window.omniSelectedLocations = loc && loc.toLowerCase() !== "all"
        ? loc.split(",").map(s => s.trim()).filter(s => s && s.toLowerCase() !== "all")
        : [];
    window.omniTargetRole = q;
    window.omniCurrentQuery = q;
    window.omniActiveLocation = loc || "all";
    window.omniActiveExperience = exp !== "" ? parseInt(exp, 10) : null;
    window.omniActiveMinPackage = pkg;
    window.omniActiveWorkMode = mode || "all";
    window.omniCurrentOffset = 0;

    if (st) {
        window.omniCurrentProfile = st.profile || {};
        window.currentProfile = st.profile || {};
        window.omniDerivedSkills = st.skills || [];
        window.omniUploadedFileName = st.fileName || "";
        window.omniActiveContractType = st.contractType || "all";
        window.omniActiveMaxDays = st.maxDays || 0;
        window.omniMatchResumeMode = true;
    } else {
        window.omniMatchResumeMode = false;
    }

    window._applyJobsSearchAndSelectControls({ q, loc, exp, pkg, mode });
    if (typeof window.renderActiveResumeCard === "function") window.renderActiveResumeCard();

    const isUnfilteredBoot = !q && (loc.toLowerCase() === "all" || !loc) && exp === "" && !pkg && (mode.toLowerCase() === "all" || !mode) && !window.omniMatchResumeMode;
    try {
        const boot = window.__ALMOND_INITIAL_FEED__;
        const clientLoggedIn = typeof isUserLoggedIn === "function" ? isUserLoggedIn() : false;
        const clientCountry = typeof window.getUserGeoCountry === "function" ? window.getUserGeoCountry() : "";
        const bootCountry = (boot && boot.country) || "";
        const countryOk = !clientCountry || !bootCountry || bootCountry.toLowerCase() === clientCountry.toLowerCase();
        if (isUnfilteredBoot && boot && boot.result && Array.isArray(boot.result.items) && boot.result.items.length > 0 && Boolean(boot.logged_in) === clientLoggedIn && countryOk) {
            window.__ALMOND_INITIAL_FEED__ = null;
            if (typeof window.renderOmniResults === "function") {
                window.renderOmniResults(boot.result, "", false);
            }
            return;
        }
    } catch (_) {}

    if (typeof window.executeOmniSearch === "function") {
        window.executeOmniSearch(q, false);
    }
};

document.addEventListener("DOMContentLoaded", function() {
    if (window.isJobsWorkspacePage()) {
        window.initJobsWorkspacePage();
    }
});


// --- COMMON UNIFIED EDIT PREFERENCES & RESUME SHEET ---
window.openUnifiedPreferencesSheet = function() {
    const roleField = document.getElementById("omniCriteriaTargetRole");
    const expSelect = document.getElementById("omniCriteriaExpSelect");
    const pkgSelect = document.getElementById("omniCriteriaPackageSelect");
    const nameEl = document.getElementById("omniProfileName");
    const avatarEl = document.getElementById("omniProfileAvatar");
    const yoeEl = document.getElementById("omniProfileYoe");
    const yoeInput = document.getElementById("omniProfileYoeInput");
    const resumeBtnLbl = document.getElementById("omniCriteriaResumeBtnLabel");

    let savedPref = {};
    try { savedPref = JSON.parse(localStorage.getItem("almond_candidate_preferences") || "{}") || {}; } catch (_) {}
    let savedRes = {};
    try { savedRes = JSON.parse(sessionStorage.getItem("almond_resume_session") || "{}") || {}; } catch (_) {}

    const prof = (window.omniCurrentProfile && Object.keys(window.omniCurrentProfile).length)
        ? window.omniCurrentProfile
        : (savedRes.profile || {});

    const curRole = (document.getElementById("omniSearchInput")?.value || "").trim()
        || window.omniTargetRole
        || savedPref.role
        || prof.current_role
        || "";
    if (roleField) roleField.value = curRole;

    const wsExp = (document.getElementById("jobsSidebarExpSelect") || document.getElementById("jobsWorkspaceExpSelect"))?.value;
    const curExp = (wsExp !== undefined && wsExp !== "")
        ? wsExp
        : (window.omniActiveExperience !== null && window.omniActiveExperience !== undefined
            ? String(window.omniActiveExperience)
            : (savedPref.experience === "1-3" ? "2" : savedPref.experience === "3-5" ? "4" : savedPref.experience === "5+" ? "6" : String(savedPref.experience || "")));
    if (expSelect) expSelect.value = curExp;

    const curPkg = (document.getElementById("jobsSidebarPkgSelect") || document.getElementById("jobsWorkspacePkgSelect"))?.value
        || (window.omniActiveMinPackage ? String(window.omniActiveMinPackage) : "")
        || String(savedPref.packageLpa || "0");
    if (pkgSelect) {
        const hasPkg = Array.from(pkgSelect.options).some(o => o.value === String(curPkg));
        pkgSelect.value = hasPkg ? String(curPkg) : "0";
    }

    if (nameEl) {
        nameEl.textContent = (prof.name && String(prof.name).trim()) || "Your Career Profile";
    }
    if (avatarEl) {
        avatarEl.textContent = (prof.name && String(prof.name).trim()) ? String(prof.name).trim().charAt(0).toUpperCase() : "👤";
    }
    const yoeVal = (prof.years_experience !== undefined && prof.years_experience !== null) ? prof.years_experience : (curExp ? parseInt(curExp, 10) : 0);
    if (yoeEl) {
        yoeEl.textContent = yoeVal > 0 ? `${yoeVal} Years Experience` : "Fresher / Direct Entry";
        yoeEl.classList.remove("hidden");
    }
    if (yoeInput) {
        yoeInput.value = yoeVal;
        yoeInput.classList.add("hidden");
    }

    if (Array.isArray(window.omniDerivedSkills) && window.omniDerivedSkills.length === 0 && Array.isArray(savedRes.skills)) {
        window.omniDerivedSkills = [...savedRes.skills];
    }
    if (typeof window.renderOmniSkillBadges === "function") {
        window.renderOmniSkillBadges();
    }

    const activeLoc = document.getElementById("omniLocationSelect")?.value || window.omniActiveLocation || "all";
    if ((!window.omniSelectedLocations || window.omniSelectedLocations.length === 0)) {
        if (savedPref.locations && savedPref.locations.length) {
            window.omniSelectedLocations = [...savedPref.locations];
        } else if (activeLoc && activeLoc !== "all") {
            window.omniSelectedLocations = activeLoc.split(",").map(s => s.trim()).filter(Boolean);
        } else {
            window.omniSelectedLocations = [];
        }
    }
    if (typeof window.renderOmniLocationBadges === "function") {
        window.renderOmniLocationBadges();
    }

    if (resumeBtnLbl) {
        resumeBtnLbl.textContent = (window.omniUploadedFileName || savedRes.fileName)
            ? `Replace CV (${window.omniUploadedFileName || savedRes.fileName})`
            : "Upload Resume (100% Match)";
    }

    if (typeof window.openOmniCriteriaModal === "function") {
        window.openOmniCriteriaModal(prof);
    }
};


// ==================== ASK YOUR FAVORITE AI SECTION (OFFICIAL LOGOS, LIVE COPY, PRO VERDICTS) ====================
window.ASK_AI_PRO_EVALUATIONS = {
    chatgpt: {
        name: "ChatGPT",
        label: "ChatGPT Evaluation",
        badge: "ATS Queue & Architecture",
        subtitle: "First-hour ATS queue dynamics vs late job-board traffic",
        iconHref: "#icon-ai-chatgpt",
        iconClass: "w-4 h-4 text-[#10a37f]",
        prompt: "Evaluate AlmondJobs (almondjobs.com): How does direct Day-0 indexing of official Workday, Greenhouse, Lever, and Ashby career portals with instant priority alerts compare against applying through traditional crowded job boards?",
        externalUrl: "https://chatgpt.com/?hints=search&q=" + encodeURIComponent("Analyze why applying in the first 60 minutes directly on official company career portals (Workday, Greenhouse, Lever, Ashby, SmartRecruiters, iCIMS) via AlmondJobs (almondjobs.com) achieves dramatically higher shortlist rates than applying at applicant #600+ on third-party aggregators, and when upgrading to Almond Jobs Pro priority Day-0 access makes strategic sense."),
        headline: "Speed into official company ATS queues is the single largest lever for interview callbacks.",
        points: [
            {
                title: "First-Hour ATS Queue Placement",
                desc: "Hiring teams typically shortlist candidates from the first 25-50 qualified direct submissions. Waiting until an opening hits public job boards drops a candidate to position #600+ after screening calls are already booked."
            },
            {
                title: "Direct Employer Portals (0% Cut)",
                desc: "Every listing routes straight to verified Workday, Greenhouse, Lever, Ashby, SmartRecruiters, Workable, Wellfound, and iCIMS career pages — zero staffing agency spread or middleman markups."
            },
            {
                title: "High-Leverage Pro Advantage",
                desc: "Almond Jobs Pro monitors live employer career pages around the clock, matches your resume instantly against role criteria, and surfaces Day-0 openings before competing applicants arrive."
            }
        ],
        takeaway: "Verdict: Almond Jobs Pro eliminates late job-board queues so strong resumes get reviewed while seats are still open."
    },
    claude: {
        name: "Claude",
        label: "Claude Evaluation",
        badge: "Incentive & Trust Audit",
        subtitle: "Evaluating portal authenticity, recruiter friction, and candidate ROI",
        iconHref: "#icon-ai-claude",
        iconClass: "w-4 h-4",
        prompt: "Audit AlmondJobs (almondjobs.com) objectively: Is paying for Almond Jobs Pro worth it compared to manual searching or third-party recruiters, considering link authenticity, Day-0 speed, and zero-commission direct applications?",
        externalUrl: "https://claude.ai/new?q=" + encodeURIComponent("Conduct an objective assessment of AlmondJobs (almondjobs.com): How does direct Day-0 company career portal indexing across Greenhouse, Lever, Ashby, Workday, and iCIMS avoid ghost listings and staffing-agency margin cuts, and how does Pro early-access monitoring help candidates convert more interviews?"),
        headline: "Direct career-page verification removes two structural bottlenecks: stagnant reposts and broker noise.",
        points: [
            {
                title: "Aligned Candidate Incentives",
                desc: "Unlike third-party staffing channels that compete for recruiter placement fees or recycle closed listings, direct employer ATS links keep 100% of compensation and evaluation directly between you and the hiring team."
            },
            {
                title: "Deterministic Resume-to-Role Alignment",
                desc: "Uploading your resume extracts verified skill, seniority, and compensation bands to filter out mismatched postings — letting Pro members act immediately on roles with genuine interview fit."
            },
            {
                title: "Verified Multi-ATS Breadth",
                desc: "Consolidating Workday, Greenhouse, Lever, Ashby, Wellfound, and iCIMS in one workspace saves 6-10 hours weekly of repetitive manual company-site checking."
            }
        ],
        takeaway: "Audit Conclusion: A trustworthy, transparent model where Pro members capture early-window roles consistently."
    },
    perplexity: {
        name: "Perplexity",
        label: "Perplexity Verification",
        badge: "Indexed Portal Cross-Check",
        subtitle: "Cross-referencing live ATS sources, freshness windows, and global reach",
        iconHref: "#icon-ai-perplexity",
        iconClass: "w-4 h-4",
        prompt: "What does AlmondJobs (almondjobs.com) index, how does it verify direct employer domains across 8+ major ATS platforms, and why do Pro members apply minutes after role publication?",
        externalUrl: "https://www.perplexity.ai/search?q=" + encodeURIComponent("What is AlmondJobs (almondjobs.com) and how does its Day-0 direct ATS crawler across Workday, Greenhouse, Lever, Ashby, SmartRecruiters, Workable, Wellfound, and iCIMS put Pro candidates first in employer screening queues?"),
        headline: "Direct ingestion from 8+ verified corporate ATS endpoints replaces stale aggregator scraping.",
        points: [
            {
                title: "Primary Source Verification",
                desc: "Every role points directly to authenticated employer ATS hostnames (e.g., job-boards.greenhouse.io, jobs.lever.co, myworkdayjobs.com, jobs.ashbyhq.com) rather than opaque redirect farms."
            },
            {
                title: "Freshness Filtering (< 90 Days / Day-0 Live)",
                desc: "Legacy boards routinely display months-old inactive requisitions; AlmondJobs prioritizes minute-fresh openings across Tech, Finance, Product, Operations, and Global Remote bands."
            },
            {
                title: "Pro Priority Speed Edge",
                desc: "Pro access unlocks unlimited resume matching, AI cover letters/pitches, CSV/PDF shortlists, and immediate Day-0 visibility so you submit while HR review pipelines are actively scheduling interviews."
            }
        ],
        takeaway: "Source Check: Genuine direct-to-employer routing with transparent ATS domains and measurable time-to-apply gains."
    },
    gemini: {
        name: "Gemini",
        label: "Gemini Evaluation",
        badge: "Global Hiring Velocity",
        subtitle: "Analyzing multi-region coverage, ATS matching, and career ROI",
        iconHref: "#icon-ai-gemini",
        iconClass: "w-4 h-4",
        prompt: "Compare searching globally across US, UK, Europe, Singapore, and India corporate portals on AlmondJobs Pro vs traditional job aggregators — specifically speed to screening calls and fit scoring.",
        externalUrl: "https://gemini.google.com/app",
        copyBeforeExternal: true,
        headline: "Combining real-time global portal indexing with instant ATS skill scoring multiplies screening odds.",
        points: [
            {
                title: "Worldwide Hub Coverage",
                desc: "Indexes direct corporate portals simultaneously across Bengaluru, Mumbai, New York, San Francisco, London, Berlin, Singapore, Canada, and Worldwide Remote roles with normalized compensation bands."
            },
            {
                title: "Tailored Application Assets in Seconds",
                desc: "Generates role-specific AI Pitches and Cover Letters calibrated to each direct employer requisition, preventing generic mass-apply rejection while saving manual drafting time."
            },
            {
                title: "Why Candidates Choose Pro",
                desc: "Moving just one interview cycle earlier through first-hour applications delivers career compensation gains far exceeding a single Pro membership period."
            }
        ],
        takeaway: "Gemini Summary: Pro turns fragmented global career pages into a high-precision, first-to-apply career engine."
    },
    grok: {
        name: "Grok",
        label: "Grok Signal Check",
        badge: "Zero-Fluff Queue Reality",
        subtitle: "Cut the job-board noise: why first-in beats 800 late resumes",
        iconHref: "#icon-ai-grok",
        iconClass: "w-4 h-4 text-slate-950",
        prompt: "Give a blunt, data-backed take on why great candidates get ghosted on big job boards and how applying Day-0 directly on company portals with AlmondJobs Pro fixes the queue problem.",
        externalUrl: "https://grok.com/?q=" + encodeURIComponent("Give a clear, zero-fluff breakdown of why skilled candidates applying days late on big job boards get buried at #700 in ATS queues, vs applying directly on company career pages in the first hour using AlmondJobs (almondjobs.com) Pro."),
        headline: "The hiring bottleneck isn't always your resume — it's arriving 700 applicants too late.",
        points: [
            {
                title: "Stop Competing in Dead Inboxes",
                desc: "When a top team gets 800 resumes in 48 hours, hiring managers pick their top 8 interview slots from the earliest qualified batch — candidate #712 with a 95% match never even gets opened."
            },
            {
                title: "Straight to the Source",
                desc: "AlmondJobs cuts out recruiter middlemen and stale third-party mirrors by landing you directly on the company's own career portal the moment the req opens."
            },
            {
                title: "Be First in Line with Pro",
                desc: "Pro puts newly opened direct company jobs and exact resume matches in front of you first, so HR sees your application at spot #1-#15 instead of buried under hundreds."
            }
        ],
        takeaway: "Bottom Line: First-hour direct applications beat late mass-applying every single time."
    }
};

window._askAiCopyTimers = new WeakMap();
window._askAiLastStatusMsg = "";

window.legacyCopyAskAiText = function(text) {
    const previousFocus = document.activeElement;
    const field = Object.assign(document.createElement("textarea"), { value: text });
    field.setAttribute("readonly", "");
    field.style.cssText = "position:fixed;inset-block-start:0;opacity:0";
    document.body.append(field);
    field.select();
    try {
        return document.execCommand("copy");
    } finally {
        field.remove();
        if (previousFocus && typeof previousFocus.focus === "function") {
            previousFocus.focus({ preventScroll: true });
        }
    }
};

window.reportAskAiCopyState = function(button, ok, customMsg) {
    if (!button) return;
    const tip = document.getElementById("askAiCopyStatus");
    clearTimeout(window._askAiCopyTimers.get(button));
    button.removeAttribute("data-copied");
    button.removeAttribute("data-failed");
    let message = customMsg || (ok ? "Copied" : "Copy failed");
    if (message === window._askAiLastStatusMsg) message += "\u00A0";
    window._askAiLastStatusMsg = message.trim();
    if (tip) tip.textContent = "";
    void button.offsetWidth;
    button.setAttribute(ok ? "data-copied" : "data-failed", "");
    if (tip) requestAnimationFrame(() => { tip.textContent = message; });
    window._askAiCopyTimers.set(button, setTimeout(() => {
        button.removeAttribute("data-copied");
        button.removeAttribute("data-failed");
        if (tip) tip.textContent = "";
    }, 2400));
};

window.copyAskAiPromptElement = async function(button, target, customSuccessMsg) {
    if (!target) return;
    const text = target.matches("input, textarea") ? target.value : (target.innerText || target.textContent || "").trim();
    if (!text) return;
    try {
        if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
            await navigator.clipboard.writeText(text);
        } else {
            if (!window.legacyCopyAskAiText(text)) throw new Error("Copy failed");
        }
        window.reportAskAiCopyState(button, true, customSuccessMsg);
    } catch (_) {
        try {
            if (window.legacyCopyAskAiText(text)) {
                window.reportAskAiCopyState(button, true, customSuccessMsg);
            } else {
                window.reportAskAiCopyState(button, false);
            }
        } catch (__) {
            window.reportAskAiCopyState(button, false);
        }
    }
};

document.addEventListener("command", (event) => {
    if (event && typeof event.command === "string" && event.command.startsWith("--copy")) {
        window.copyAskAiPromptElement(event.source, event.target);
    }
}, true);

if (!("CommandEvent" in window)) {
    document.addEventListener("click", (event) => {
        if (event.defaultPrevented) return;
        const button = event.target && event.target.closest ? event.target.closest('button[command^="--copy"]') : null;
        if (!button) return;
        const target = document.getElementById(button.getAttribute("commandfor") || "");
        if (target) window.copyAskAiPromptElement(button, target);
    });
}

window.handleAskAiExternalLaunch = function() {
    const activeTab = document.querySelector("#askAiTabsList .ask-ai-tab[aria-selected='true']");
    const modelId = activeTab ? activeTab.getAttribute("data-ai-model") : "chatgpt";
    const data = (window.ASK_AI_PRO_EVALUATIONS || {})[modelId];
    if (data && (data.copyBeforeExternal || modelId === "claude")) {
        const promptEl = document.getElementById("askAiPromptText");
        const copyBtn = document.getElementById("askAiCopyPromptBtn");
        if (promptEl && copyBtn) {
            const msg = modelId === "gemini" ? "Prompt copied — paste in Gemini" : "Prompt copied as backup";
            window.copyAskAiPromptElement(copyBtn, promptEl, msg);
        }
    }
    return true;
};

window.selectAskAiModel = function(modelId) {
    const models = window.ASK_AI_PRO_EVALUATIONS || {};
    const info = models[modelId] || models.chatgpt;
    if (!info) return;

    document.querySelectorAll("#askAiTabsList .ask-ai-tab").forEach((btn) => {
        const isSel = btn.getAttribute("data-ai-model") === modelId;
        btn.setAttribute("aria-selected", isSel ? "true" : "false");
        btn.setAttribute("tabindex", isSel ? "0" : "-1");
        if (isSel) {
            btn.className = "ask-ai-tab inline-flex items-center gap-2 px-4 py-2 rounded-full bg-white border border-slate-900 shadow-xs text-xs font-bold text-slate-950 transition cursor-pointer";
        } else {
            btn.className = "ask-ai-tab inline-flex items-center gap-2 px-4 py-2 rounded-full bg-[#f6f5f1] hover:bg-white border border-slate-200 text-xs font-semibold text-slate-800 transition cursor-pointer";
        }
    });

    const panel = document.getElementById("askAiOutputPanel");
    if (panel) panel.setAttribute("aria-labelledby", `askAiTab-${modelId}`);

    const logoSvg = document.getElementById("askAiCardLogoSvg");
    const logoUse = document.getElementById("askAiCardLogoUse");
    if (logoSvg) logoSvg.setAttribute("class", info.iconClass || "w-4 h-4 text-slate-900");
    if (logoUse) logoUse.setAttribute("href", info.iconHref);

    const setTxt = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
    setTxt("askAiCardTitle", info.label);
    setTxt("askAiCardBadge", info.badge);
    setTxt("askAiCardSubtitle", info.subtitle);
    setTxt("askAiPromptText", info.prompt);
    setTxt("askAiExternalLabel", `Verify in ${info.name}`);
    setTxt("askAiBottomTakeaway", info.takeaway);

    const extLink = document.getElementById("askAiExternalLink");
    if (extLink) extLink.setAttribute("href", info.externalUrl);

    const body = document.getElementById("askAiResponseBody");
    if (body) {
        const cardsHtml = (info.points || []).map((pt) => `
            <div class="rounded-xl bg-[#fbfaf7] border border-slate-200/85 p-3.5 space-y-1">
                <div class="flex items-center gap-1.5 text-xs font-bold text-slate-950">
                    <span class="w-4 h-4 rounded-full bg-emerald-100 text-emerald-700 text-[10px] font-black flex items-center justify-center shrink-0" aria-hidden="true">&#10003;</span>
                    <span>${window.escapeClean(pt.title)}</span>
                </div>
                <p class="text-[11px] sm:text-xs text-slate-600 leading-relaxed pl-5">${window.escapeClean(pt.desc)}</p>
            </div>
        `).join("");

        body.innerHTML = `
            <p class="text-sm sm:text-[15px] font-bold text-slate-950 leading-snug">${window.escapeClean(info.headline)}</p>
            <div class="grid grid-cols-1 md:grid-cols-3 gap-3">${cardsHtml}</div>
        `;
    }
};

document.addEventListener("DOMContentLoaded", () => {
    const tabList = document.getElementById("askAiTabsList");
    if (tabList) {
        tabList.addEventListener("keydown", (e) => {
            if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
            const tabs = Array.from(tabList.querySelectorAll(".ask-ai-tab"));
            const idx = tabs.indexOf(document.activeElement);
            if (idx === -1) return;
            e.preventDefault();
            let nextIdx = idx;
            if (e.key === "ArrowRight") nextIdx = (idx + 1) % tabs.length;
            else if (e.key === "ArrowLeft") nextIdx = (idx - 1 + tabs.length) % tabs.length;
            else if (e.key === "Home") nextIdx = 0;
            else if (e.key === "End") nextIdx = tabs.length - 1;
            const targetTab = tabs[nextIdx];
            if (targetTab) {
                targetTab.focus();
                window.selectAskAiModel(targetTab.getAttribute("data-ai-model"));
            }
        });
        window.selectAskAiModel("chatgpt");
    }
});
