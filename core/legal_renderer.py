"""
Almond Jobs — Official Legal, Privacy & Cookie Preferences Renderer
Operated by PantherClaws Enterprises (https://almondjobs.com)
Comprehensive enterprise-grade Terms of Use, Privacy Policy, Interactive
Your Privacy Choices center, Refund Policy, and Contact Us pages.
"""


_PRIVACY_CHOICES_ICON = """<svg width="24" height="11" style="width:24px;height:11px;display:inline-block;vertical-align:middle;margin-left:4px;flex-shrink:0;" viewBox="0 0 30 14" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><rect x="0.5" y="0.5" width="29" height="13" rx="6.5" fill="white" stroke="#2563EB"/><path d="M15.5 0.5H23C26.5899 0.5 29.5 3.41015 29.5 7C29.5 10.5899 26.5899 13.5 23 13.5H15.5V0.5Z" fill="#2563EB"/><path d="M5.5 7.2L7.7 9.4L12.2 4.8" stroke="#2563EB" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/><path d="M19.8 4.8L24.2 9.2M24.2 4.8L19.8 9.2" stroke="white" stroke-width="1.5" stroke-linecap="round"/></svg>"""


def _base_legal_layout(
    title: str,
    subtitle: str,
    content_html: str,
    canonical_path: str,
    badge_text: str = "Official Policy Document",
    last_updated: str = "December 10, 2026",
) -> str:
    return f"""<!DOCTYPE html>
<html lang="en" class="scroll-smooth">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>{title} — Almond Jobs</title>
    <meta name="description" content="{subtitle}">
    <meta name="robots" content="index, follow">
    <link rel="canonical" href="https://almondjobs.com{canonical_path}">
    <link rel="icon" type="image/x-icon" href="/favicon.ico?v=6">
    <script src="/static/tailwind-cdn.js"></script>
    <link href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800;900&display=swap" rel="stylesheet">
    <style>
        html {{ scroll-padding-top: 84px; }}
        body {{ font-family: 'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, sans-serif; margin: 0; background: #fafaf9; color: #0f172a; }}
        .policy-short {{ background: #f8fafc; border-left: 3px solid #7c3aed; padding: 10px 14px; border-radius: 0 12px 12px 0; font-size: 13px; color: #334155; }}
        .almond-legal-wrap {{ max-width: 56rem; margin: 0 auto; padding: 2.75rem 1.25rem 3.5rem; width: 100%; box-sizing: border-box; }}
        .almond-legal-card {{ background: #ffffff; border: 1px solid #e2e8f0; border-radius: 1.5rem; padding: 2.25rem; box-shadow: 0 1px 3px rgba(15,23,42,0.05); }}
        .almond-switch-pill {{ position: relative; display: inline-flex; align-items: center; width: 44px; height: 24px; border-radius: 9999px; background-color: #cbd5e1; transition: background-color 0.2s ease; flex-shrink: 0; }}
        .almond-switch-knob {{ position: absolute; top: 2px; left: 2px; width: 20px; height: 20px; border-radius: 9999px; background-color: #ffffff; box-shadow: 0 1px 2px rgba(15,23,42,0.22); transition: transform 0.2s ease; pointer-events: none; }}
        input.almond-switch-input:checked + .almond-switch-pill {{ background-color: #059669; }}
        input.almond-switch-input:checked + .almond-switch-pill .almond-switch-knob {{ transform: translateX(20px); }}
        input.almond-switch-input:focus-visible + .almond-switch-pill {{ outline: 2px solid #7c3aed; outline-offset: 2px; }}
    </style>
</head>
<body class="bg-stone-50 text-slate-900 min-h-screen flex flex-col justify-between antialiased">

    <!-- Top Navigation Header -->
    <header class="w-full bg-white/95 backdrop-blur-md border-b border-slate-200 sticky top-0 z-40 px-4 sm:px-8 py-3.5 shadow-2xs">
        <div class="max-w-5xl mx-auto flex items-center justify-between">
            <a href="/" class="flex items-center gap-2.5 hover:opacity-90 transition no-underline text-slate-950">
                <img src="/static/favicon-192x192.png?v=6" alt="Almond Jobs Logo" width="28" height="28" style="width:28px;height:28px;border-radius:6px;object-fit:cover;">
                <span class="font-black text-lg tracking-tight text-slate-950">Almond<span class="text-violet-600">Jobs</span></span>
            </a>
            <div class="flex items-center gap-3">
                <a href="/privacy-choices" class="hidden sm:inline-flex items-center px-3 py-1.5 rounded-full bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-700 text-xs font-semibold transition no-underline">
                    Your Privacy Choices {_PRIVACY_CHOICES_ICON}
                </a>
                <a href="/" class="px-4 py-1.5 rounded-full bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold transition no-underline">
                    &larr; Back to Platform
                </a>
            </div>
        </div>
    </header>

    <!-- Main Content Container -->
    <main class="almond-legal-wrap max-w-4xl mx-auto px-4 sm:px-6 py-10 sm:py-14 w-full flex-1">
        <div class="almond-legal-card bg-white rounded-3xl p-6 sm:p-10 border border-slate-200 shadow-sm space-y-8">
            <div class="border-b border-slate-100 pb-5">
                <div class="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-violet-50 border border-violet-200 text-violet-800 text-[11px] font-bold mb-3">
                    <span>{badge_text}</span>
                    <span class="text-slate-400">&bull;</span>
                    <span>Last Updated: {last_updated}</span>
                </div>
                <h1 class="text-2xl sm:text-4xl font-black text-slate-950 tracking-tight">{title}</h1>
                <p class="text-slate-600 text-xs sm:text-sm mt-2">{subtitle}</p>
            </div>

            <div class="prose prose-slate max-w-none text-xs sm:text-sm leading-relaxed text-slate-700 space-y-7">
                {content_html}
            </div>
        </div>
    </main>

    <!-- Footer Links -->
    <footer class="w-full bg-white border-t border-slate-200 py-8 px-4 text-center text-xs text-slate-500">
        <div class="max-w-5xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-4">
            <span>&copy; 2026 Almond Jobs &mdash; Operated by PantherClaws Enterprises. All rights reserved.</span>
            <div class="flex items-center gap-3.5 font-semibold text-slate-600 flex-wrap justify-center">
                <a href="/terms" class="hover:text-violet-600 transition">Terms of Use</a>
                <span>&bull;</span>
                <a href="/privacy" class="hover:text-violet-600 transition">Privacy Policy</a>
                <span>&bull;</span>
                <a href="/privacy-choices" class="hover:text-violet-600 transition inline-flex items-center">Your Privacy Choices {_PRIVACY_CHOICES_ICON}</a>
                <span>&bull;</span>
                <a href="/refund-policy" class="hover:text-violet-600 transition">Refund Policy</a>
                <span>&bull;</span>
                <a href="/contact" class="hover:text-violet-600 transition">Contact Us</a>
            </div>
        </div>
    </footer>

</body>
</html>
"""


def render_terms_page() -> str:
    content = """
    <section class="space-y-3">
        <h2 class="text-base sm:text-lg font-black text-slate-900">1. Agreement to Terms</h2>
        <p>These Terms of Use constitute a legally binding agreement made between you, whether personally or on behalf of an entity ("you"), and <strong>PantherClaws Enterprises</strong> (Sole Proprietorship, doing business as <strong>Almond Jobs</strong>, located at 153/1A, Kadai Veethi, Kalapatty, Coimbatore, Tamil Nadu &ndash; 641048, India; "we", "us", or "our"), governing your access to and use of <strong>https://almondjobs.com</strong>, including all sub-pages (such as <code>/jobs</code> and <code>/start</code>), APIs, mobile experiences, and software features connected thereto (collectively, the "Site" or "Services").</p>
        <p>By accessing or using the Site, you acknowledge that you have read, understood, and agreed to be bound by these Terms of Use along with our <a href="/privacy" class="text-violet-600 underline font-semibold">Privacy Policy</a>, <a href="/privacy-choices" class="text-violet-600 underline font-semibold">Your Privacy Choices</a>, and <a href="/refund-policy" class="text-violet-600 underline font-semibold">Refund Policy</a>, which are incorporated herein by reference. <strong>IF YOU DO NOT AGREE WITH ALL OF THESE TERMS OF USE, YOU MUST DISCONTINUE USING THE SITE IMMEDIATELY.</strong></p>
        <p>We reserve the right to update or modify these Terms at any time. Minor clarifications become effective upon posting with an updated "Last Updated" date; material changes affecting your rights will be communicated via an on-site notice or email. Continued use of the Site after revisions are posted constitutes acceptance of the updated Terms.</p>
        <p>The Site is intended strictly for individuals who are at least <strong>18 years of age</strong>. Persons under 18 are not permitted to register or use the Site. The Site is not engineered to satisfy industry-specific statutory regimes such as HIPAA, FISMA, or GLBA; if your activities require compliance with those laws, you may not use the Site.</p>
    </section>

    <section class="space-y-3">
        <h2 class="text-base sm:text-lg font-black text-slate-900">2. Description of the Platform &amp; Role Disclaimers</h2>
        <p>Almond Jobs is a direct career-portal search engine and AI-assisted application preparation platform. We index publicly listed corporate vacancies directly from official company career portals and Applicant Tracking Systems (including Greenhouse, Ashby, Lever, Workday, SmartRecruiters, and direct company career domains), provide resume-matching tools, and generate candidate pitch briefs, cover letters, and downloadable job dossiers.</p>
        <p><strong>Technology Platform — Not a Recruitment Agency:</strong> Almond Jobs does not operate as a staffing broker, contingency headhunter, or employer. We never charge placement commissions, take salary cuts, or guarantee interviews or job offers. Final application submission and all hiring decisions rest solely between you and the prospective employer on their official career portal.</p>
    </section>

    <section class="space-y-3">
        <h2 class="text-base sm:text-lg font-black text-slate-900">3. Intellectual Property Rights</h2>
        <p>Unless otherwise indicated, the Site — including all source code, search ranking pipelines, databases, interactive interfaces, typography, custom illustrations, audio/video assets, and text (collectively, the "Content", excluding Candidate User Content) — as well as the <strong>Almond Jobs</strong> and <strong>PantherClaws Enterprises</strong> logos, service marks, and trademarks (the "Marks") are owned or licensed by us and protected under Indian and international copyright, trademark, and unfair-competition laws.</p>
        <p>Third-party corporate names and ATS logos displayed on the Site are the trademarks of their respective owners and are shown solely for nominative identification of public employer career portals. Provided you comply with these Terms, we grant you a limited, revocable, non-exclusive, non-transferable license to access the Site and export job dossiers strictly for your personal, non-commercial job search.</p>
    </section>

    <section class="space-y-3">
        <h2 class="text-base sm:text-lg font-black text-slate-900">4. User Representations &amp; Account Registration</h2>
        <p>By accessing or registering on the Site, you represent and warrant that: (1) all registration, feedback, and profile details you submit are truthful, accurate, current, and complete; (2) you have legal capacity and are at least 18 years old; (3) you will safeguard your password, OTP codes, and session tokens; (4) you will not access the Site via unauthorized automated scripts or scrapers; and (5) your usage complies with all applicable local, national, and international laws.</p>
        <p>We reserve the right to suspend, restrict, or terminate accounts containing fabricated contact details, abusive inputs, or policy violations.</p>
    </section>

    <section class="space-y-3">
        <h2 class="text-base sm:text-lg font-black text-slate-900">5. Prohibited Activities &amp; Automated Access Restrictions</h2>
        <p>For purposes of this Section, <strong>"Automated Means"</strong> refers to any automated or non-human mechanism for interacting with the Site — including web scrapers, crawlers, spiders, headless browsers, automated browser scripts, data-mining tools, credential-stuffing bots, or AI/agentic workflows that query or extract data without ordinary manual human interaction. <strong>"Authorized Automated Access"</strong> refers exclusively to automated access expressly authorized by Almond Jobs in writing.</p>
        <p>As a user of the Site, you agree not to:</p>
        <ul class="list-disc pl-5 space-y-1.5">
            <li>Use Automated Means (except Authorized Automated Access) to query, scrape, mirror, bulk-export, cache, or harvest job listings, candidate data, or Content.</li>
            <li>Bypass, defeat, or interfere with our BotShield defenses, rate limits, CAPTCHA checks, CSRF tokens, Paywall/Pro gates, or authentication controls.</li>
            <li>Rotate multiple synthetic accounts, proxy IPs, or forged headers/user-agents to evade security limits or re-gain access after suspension.</li>
            <li>Systematically compile or enrich any competing job aggregator, talent directory, dataset, or commercial database using data obtained from Almond Jobs.</li>
            <li>Use Site pages, indexed job feeds, STAR outputs, or cover letters to train, fine-tune, benchmark, or validate any external artificial-intelligence or machine-learning model without our express prior written consent.</li>
            <li>Attempt to reverse engineer, decompile, decipher, copy, or frame our frontend/backend software modules, or introduce viruses, SQL injection payloads, CSV formula payloads, or denial-of-service loads.</li>
            <li>Impersonate another person, submit deceptive feedback under false identities, or use any information from the Site to spam, harass, or defraud others.</li>
        </ul>
    </section>

    <section class="space-y-3">
        <h2 class="text-base sm:text-lg font-black text-slate-900">6. Candidate User Content</h2>
        <p>When you upload a resume, enter target roles, submit feedback, or save profile preferences ("User Content"), <strong>you retain full ownership</strong> and intellectual property rights in your underlying materials. We do not treat your private resume or profile data as public.</p>
        <p>You grant Almond Jobs a limited, non-exclusive, worldwide, royalty-free license solely to parse, store, index, match, display back to you, and process your User Content as required to provide and secure our Services in accordance with our <a href="/privacy" class="text-violet-600 underline font-semibold">Privacy Policy</a>. This license ends when you delete your User Content or account, subject only to essential legal/backup retention periods.</p>
    </section>

    <section class="space-y-3">
        <h2 class="text-base sm:text-lg font-black text-slate-900">7. Artificial Intelligence &amp; Machine Learning Features</h2>
        <p>Almond Jobs integrates AI-assisted features to extract resume skills, rank job relevance, draft personalized STAR interview pitches, and generate tailored cover letters ("AI Outputs" created from your "AI Inputs").</p>
        <ul class="list-disc pl-5 space-y-1.5">
            <li><strong>Ownership of Outputs:</strong> You retain ownership of your AI Inputs, and we assign to you all rights in the tailored pitches and cover letters generated for you from your inputs. Because generative outputs are probabilistic, similar phrasing may independently be generated for other candidates.</li>
            <li><strong>Human Review Required:</strong> AI Outputs may contain factual inaccuracies or formatting artifacts. You are solely responsible for reviewing and editing all generated resumes, pitches, and cover letters before submitting them to any employer.</li>
            <li><strong>No Automated Hiring Decisions:</strong> Almond Jobs AI assists preparation and search discovery only — it never renders automated hiring rejections or employment decisions.</li>
        </ul>
    </section>

    <section class="space-y-3">
        <h2 class="text-base sm:text-lg font-black text-slate-900">8. Pro Subscriptions, Payments &amp; Refunds</h2>
        <p>Core discovery on Almond Jobs is accessible free of charge, while paid sprint memberships (<strong>Almond Jobs Pro</strong> — 1-Month, 3-Month, and 6-Month access plans) and voluntary supporter contributions unlock higher AI generation quotas, advanced export formats, and real-time feed advantages.</p>
        <p>All payments are processed securely by our authorized payment processor, <strong>Razorpay Software Private Limited</strong> (supporting UPI, NetBanking, Debit/Credit Cards, and Wallets across supported currencies including INR, USD, GBP, and EUR). We never store card numbers, CVVs, or UPI PINs on our servers. Pricing changes apply prospectively only and never affect already active paid windows. All refund and cancellation requests are governed strictly by our <a href="/refund-policy" class="text-violet-600 underline font-semibold">Refund Policy</a>.</p>
    </section>

    <section class="space-y-3">
        <h2 class="text-base sm:text-lg font-black text-slate-900">9. Third-Party Corporate Websites &amp; Links</h2>
        <p>Clicking <code>Apply Direct</code> or external job URLs navigates you away from Almond Jobs to third-party employer websites and ATS career portals. While we actively verify feed freshness and purge expired URLs, we do not control, endorse, or guarantee external employer pages, hiring timelines, compensation accuracy, or third-party privacy practices. Your interactions with external career sites are governed exclusively by those employers' own terms and privacy policies.</p>
    </section>

    <section class="space-y-3">
        <h2 class="text-base sm:text-lg font-black text-slate-900">10. Analytics, Measurement &amp; Privacy Choices</h2>
        <p>To measure site reliability, understand search demand across global hubs, and optimize our advertising campaigns, Almond Jobs uses standard first-party telemetry, analytics tools (such as Google Analytics 4), and advertising measurement tags (such as Meta Pixel) in accordance with our <a href="/privacy" class="text-violet-600 underline font-semibold">Privacy Policy</a>. Visitors may inspect, opt out of, or customize analytics and advertising/personalization cookies at any time on our <a href="/privacy-choices" class="text-violet-600 underline font-semibold">Your Privacy Choices</a> page.</p>
    </section>

    <section class="space-y-3">
        <h2 class="text-base sm:text-lg font-black text-slate-900">11. Term, Termination, Modifications &amp; Availability</h2>
        <p>We reserve the right, in our sole discretion and without prior notice, to deny access (including blocking abusive IP addresses), suspend or terminate accounts that violate these Terms, or modify, update, or discontinue any Site feature or third-party feed integration. We do not guarantee uninterrupted uptime during server maintenance, third-party ATS outages, or network disruptions, and shall not be liable for temporary unavailability or corrupted third-party listings.</p>
    </section>

    <section class="space-y-3">
        <h2 class="text-base sm:text-lg font-black text-slate-900">12. Disclaimer &amp; Limitation of Liability</h2>
        <p>THE SITE AND ALL JOB LISTINGS, AI PITCHES, AND MATCH SCORES ARE PROVIDED ON AN "AS-IS" AND "AS-AVAILABLE" BASIS WITHOUT WARRANTIES OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING IMPLIED WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE, ACCURACY OF THIRD-PARTY EMPLOYER LISTINGS, OR NON-INFRINGEMENT.</p>
        <p>TO THE FULLEST EXTENT PERMITTED BY APPLICABLE LAW, IN NO EVENT WILL PANTHERCLAWS ENTERPRISES, ALMOND JOBS, OR OUR OFFICERS, EMPLOYEES, OR PARTNERS BE LIABLE FOR ANY INDIRECT, INCIDENTAL, CONSEQUENTIAL, SPECIAL, OR PUNITIVE DAMAGES (INCLUDING LOST INCOME OR MISSED EMPLOYMENT OPPORTUNITIES). OUR TOTAL CUMULATIVE LIABILITY FOR ANY CLAIM ARISING OUT OF OR RELATING TO THE SITE SHALL NOT EXCEED THE GREATER OF (A) THE FEES YOU ACTUALLY PAID TO US IN THE TWELVE (12) MONTHS PRIOR TO THE EVENT GIVING RISE TO LIABILITY, OR (B) INR 2,500 (OR USD 30 EQUIVALENT).</p>
    </section>

    <section class="space-y-3">
        <h2 class="text-base sm:text-lg font-black text-slate-900">13. Indemnification, Governing Law &amp; Contact Us</h2>
        <p><strong>Indemnification:</strong> You agree to defend, indemnify, and hold harmless PantherClaws Enterprises from any third-party claims, losses, or reasonable legal fees arising from your User Content, breach of these Terms, automated scraping abuse, or violation of law.</p>
        <p><strong>Governing Law &amp; Informal Resolution:</strong> These Terms are governed by the laws of <strong>India</strong>, without regard to conflict-of-law principles. Before initiating formal legal action, both parties agree to first attempt good-faith informal resolution for sixty (60) days via written notice to our compliance desk. Any unresolved disputes shall be subject to the exclusive jurisdiction of the competent courts in <strong>Coimbatore, Tamil Nadu, India</strong>, and any claim must be brought within one (1) year after the cause of action arises.</p>
        <p><strong>Electronic Communications &amp; Official Contact:</strong> Visiting the Site, creating an account, or contacting support constitutes electronic communications satisfying written legal notice requirements. Direct all legal or compliance correspondence to:</p>
        <div class="p-4 rounded-2xl bg-slate-50 border border-slate-200 text-xs text-slate-700 space-y-1">
            <p><strong>PantherClaws Enterprises (Operating Almond Jobs)</strong></p>
            <p>153/1A, Kadai Veethi, Kalapatty, Coimbatore, Tamil Nadu &ndash; 641048, India</p>
            <p>Support: <a href="mailto:almondjobs.official@gmail.com" class="text-violet-600 underline font-semibold">almondjobs.official@gmail.com</a> &bull; Legal Desk: <a href="mailto:pantherclaws.enquiry@gmail.com" class="text-violet-600 underline font-semibold">pantherclaws.enquiry@gmail.com</a></p>
        </div>
    </section>
    """
    return _base_legal_layout(
        title="Terms of Use",
        subtitle="Binding legal agreement governing access to Almond Jobs and direct employer portal discovery.",
        content_html=content,
        canonical_path="/terms",
    )


def render_privacy_page() -> str:
    content = """
    <div class="p-4 sm:p-5 rounded-2xl bg-slate-50 border border-slate-200 space-y-2">
        <div class="text-xs font-black uppercase tracking-wider text-slate-800">Table of Contents</div>
        <ol class="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-xs text-violet-700 font-semibold list-decimal pl-5">
            <li><a href="#sec1" class="hover:underline">Scope &amp; Users Covered</a></li>
            <li><a href="#sec2" class="hover:underline">Information We Collect</a></li>
            <li><a href="#sec3" class="hover:underline">How We Use Information</a></li>
            <li><a href="#sec4" class="hover:underline">Artificial Intelligence Processing</a></li>
            <li><a href="#sec5" class="hover:underline">When &amp; With Whom We Share Data</a></li>
            <li><a href="#sec6" class="hover:underline">Cookies &amp; Tracking Technologies</a></li>
            <li><a href="#sec7" class="hover:underline">Google Sign-In &amp; Third-Party Logins</a></li>
            <li><a href="#sec8" class="hover:underline">International Data Transfers</a></li>
            <li><a href="#sec9" class="hover:underline">Data Retention Timelines</a></li>
            <li><a href="#sec10" class="hover:underline">How We Keep Your Information Safe</a></li>
            <li><a href="#sec11" class="hover:underline">Minors (Under 18 Policy)</a></li>
            <li><a href="#sec12" class="hover:underline">Your Privacy Rights Globally</a></li>
            <li><a href="#sec13" class="hover:underline">Global Privacy Control (GPC) &amp; DNT</a></li>
            <li><a href="#sec14" class="hover:underline">Regional Notices (India DPDP, GDPR, US States)</a></li>
            <li><a href="#sec15" class="hover:underline">Updates, Grievance Desk &amp; Deletion</a></li>
        </ol>
    </div>

    <section id="sec1" class="space-y-3 scroll-mt-20">
        <h2 class="text-base sm:text-lg font-black text-slate-900">1. Scope &amp; Users Covered</h2>
        <div class="policy-short"><strong>In Short:</strong> This policy explains how PantherClaws Enterprises collects, uses, protects, and lets you control information across almondjobs.com whether you browse without an account or sign in as a candidate.</div>
        <p>This Privacy Policy applies to all personal and browser information processed through <strong>https://almondjobs.com</strong>, our job-search workspace (<code>/jobs</code>), guided matching flow (<code>/start</code>), support communications, and marketing pages (collectively, the "Services") operated by <strong>PantherClaws Enterprises</strong> ("Almond Jobs", "we", "us", or "our"). It covers:</p>
        <ul class="list-disc pl-5 space-y-1">
            <li><strong>Visitors:</strong> Individuals browsing public job feeds or visiting pages without signing in.</li>
            <li><strong>Registered Candidates &amp; Pro Members:</strong> Users who sign in via Email/OTP or Google, upload resumes, save/export jobs, generate AI pitches, or subscribe to Almond Jobs Pro.</li>
            <li><strong>Feedback &amp; Support Senders:</strong> Users who submit bug reports, portal requests, or billing inquiries (which require a valid Name and Email so our team can respond).</li>
        </ul>
    </section>

    <section id="sec2" class="space-y-3 scroll-mt-20">
        <h2 class="text-base sm:text-lg font-black text-slate-900">2. Information We Collect</h2>
        <div class="policy-short"><strong>In Short:</strong> We collect profile/resume data you actively submit, plus automatic technical telemetry (approximate city/region, device, language, UTM source, and on-site job searches). Browser cookies never extract your name or external accounts automatically.</div>
        <p><strong>A. Personal Information You Provide Directly:</strong></p>
        <ul class="list-disc pl-5 space-y-1">
            <li><strong>Account &amp; Identity Data:</strong> Full name, verified email address, password hash (for email accounts), or basic Google OAuth profile details.</li>
            <li><strong>Career &amp; Resume Details:</strong> Resumes/CVs (PDF/DOCX/TXT), parsed work history, skills, target role titles, preferred locations/cities, experience band, and compensation expectations.</li>
            <li><strong>Transaction Records:</strong> Razorpay Order IDs, Payment IDs, plan tier, currency, and timestamps. <em>We never collect or store full credit/debit card numbers, CVVs, banking passwords, or UPI PINs; all payment credentials are handled directly by Razorpay under PCI-DSS security.</em></li>
            <li><strong>Feedback &amp; Communications:</strong> Name, email address, category, message body, and optional job reference links submitted through our Feedback modal or email support.</li>
        </ul>
        <p><strong>B. Information Collected Automatically (Cookies, Browser &amp; Network Signals):</strong></p>
        <ul class="list-disc pl-5 space-y-1">
            <li><strong>Approximate Location &amp; Timezone:</strong> Public IP address (used for approximate city, region, and country lookup and BotShield abuse prevention), CDN country/city headers, and browser timezone (e.g., <code>Asia/Kolkata</code>) to match localized currencies and local job hubs.</li>
            <li><strong>Device, Language &amp; Network Data:</strong> Browser type/version, operating system, screen/viewport size, preferred browser language (<code>navigator.language</code>), referring URLs, and UTM / ad-click identifiers (<code>utm_source</code>, <code>utm_campaign</code>, <code>utm_adset</code>, <code>fbclid</code>).</li>
            <li><strong>On-Site Job-Search Interest &amp; Usage Activity:</strong> Search queries typed into Almond Jobs, location/work-mode filters selected, job cards clicked (<code>Apply Direct</code>), session entry/exit timestamps, dwell duration, and scroll depth.</li>
        </ul>
        <p><strong>C. What Browser Cookies Cannot &amp; Do Not Collect:</strong> Due to browser Same-Origin Security, our cookies cannot read external sites, private Chrome/Google/LinkedIn sessions, saved passwords, contacts, or your personal name unless you explicitly type your name into Sign-Up, Onboarding, Feedback, or an uploaded Resume. We do not intentionally collect government IDs (SSN, Aadhaar, Passport), health records, or biometric data.</p>
    </section>

    <section id="sec3" class="space-y-3 scroll-mt-20">
        <h2 class="text-base sm:text-lg font-black text-slate-900">3. How We Use Information</h2>
        <div class="policy-short"><strong>In Short:</strong> We use your data strictly to match fresh direct jobs, tailor resumes/pitches, process Pro plans, respond to feedback, defend against bots, and measure marketing — never to sell your resume to recruitment brokers.</div>
        <ul class="list-disc pl-5 space-y-1">
            <li><strong>Deliver Core Job Discovery &amp; Account Features:</strong> Authenticate sessions, parse resumes into structured skill vectors, rank relevant official corporate vacancies, and generate STAR pitches, cover letters, and PDF/CSV/DOCX exports.</li>
            <li><strong>Communicate &amp; Support:</strong> Send OTP verification codes, payment receipts, admin-approved Pro reminder notifications, and email replies to your submitted feedback.</li>
            <li><strong>Process Billing &amp; Prevent Fraud:</strong> Verify Razorpay signatures, enforce tier quotas, audit anomalies, and protect the platform via BotShield rate limiting.</li>
            <li><strong>Personalize &amp; Measure Marketing:</strong> Understand popular job searches across global hubs, attribute ad spend (Google Analytics 4 &amp; Meta Pixel), and optimize campaign relevance subject to your choices on <a href="/privacy-choices" class="text-violet-600 underline font-semibold">Your Privacy Choices</a>.</li>
        </ul>
    </section>

    <section id="sec4" class="space-y-3 scroll-mt-20">
        <h2 class="text-base sm:text-lg font-black text-slate-900">4. Artificial Intelligence Processing</h2>
        <div class="policy-short"><strong>In Short:</strong> AI models parse uploaded resumes and draft STAR pitches or cover letters strictly on your behalf. We do not sell your resume to AI companies or allow solely automated hiring decisions.</div>
        <p>When you upload a resume or click <code>AI Pitch</code> or <code>Cover Letter</code>, relevant excerpts from your profile and the target job description are processed by our matching engine and contracted AI inference providers strictly under data-processing safeguards prohibiting third-party model training on your personal documents.</p>
        <p><strong>No Solely Automated Decisions:</strong> Almond Jobs uses algorithmic scoring only to sort and highlight relevant jobs for your review. No AI score ever denies an application, submits a resume without you, or makes an automated hiring decision.</p>
    </section>

    <section id="sec5" class="space-y-3 scroll-mt-20">
        <h2 class="text-base sm:text-lg font-black text-slate-900">5. When &amp; With Whom We Share Data</h2>
        <div class="policy-short"><strong>In Short:</strong> We never sell your personal information for money or transfer candidate lists to agency recruiters. We share limited data only with trusted service infrastructure, at your direction, or with measurement partners subject to your opt-out controls.</div>
        <ul class="list-disc pl-5 space-y-1">
            <li><strong>Zero Recruiter Brokering:</strong> We never sell, rent, or distribute candidate resumes, emails, or phone numbers to staffing agencies or lead lists. When you click <code>Apply Direct</code>, your browser opens the employer's official portal directly.</li>
            <li><strong>Vetted Service Providers:</strong> Cloud hosting and database providers (such as Supabase / cloud infrastructure), transactional SMTP email delivery, Razorpay payment processing, AI inference providers, and security/error monitoring — each restricted contractually to performing services only for Almond Jobs.</li>
            <li><strong>Analytics &amp; Advertising Measurement Partners:</strong> When Advertising &amp; Analytics are enabled, limited identifiers (such as cookie IDs, search events, or conversion milestones like Signup/Purchase) may be shared with Google Analytics 4 or Meta Pixel to evaluate campaign performance. We <strong>never</strong> share your uploaded resume text, feedback messages, or passwords with advertising platforms.</li>
            <li><strong>Legal &amp; Business Transfers:</strong> Disclosures strictly required by valid court orders, tax/regulatory audits, fraud investigations, or a corporate restructuring under equivalent privacy safeguards.</li>
        </ul>
    </section>

    <section id="sec6" class="space-y-3 scroll-mt-20">
        <h2 class="text-base sm:text-lg font-black text-slate-900">6. Cookies &amp; Tracking Technologies</h2>
        <div class="policy-short"><strong>In Short:</strong> Necessary, Analytics, and Advertising/Personalization cookies operate by default when you visit Almond Jobs without an intrusive popup wall — and you can inspect or disable optional categories anytime at Your Privacy Choices.</div>
        <p>We classify cookies and local storage keys into three clear categories:</p>
        <ul class="list-disc pl-5 space-y-1.5">
            <li><strong>1. Necessary (Always Active):</strong> Essential for secure login sessions (<code>almond_session_token</code>), admin/CSRF security, BotShield protection, and remembering your privacy opt-out preference (<code>almond_cookie_consent</code>, <code>almond_pref_analytics</code>, <code>almond_pref_advertising</code>).</li>
            <li><strong>2. Analytics (Enabled by Default):</strong> First-party session telemetry (<code>almond_anon_id</code>), page entry/exit &amp; dwell times, approximate city/region &amp; timezone detection, and Google Analytics 4 (when configured) to measure performance and search demand.</li>
            <li><strong>3. Advertising &amp; Personalization (Enabled by Default):</strong> Cached regional hub (<code>almond_geo_location</code>), searched role &amp; location interest cookies (<code>almond_job_interest</code>), UTM attribution, and Meta Pixel ad-conversion tags. Disabling this category stops ad-pixel tracking and opts you out of cross-context ad "sharing" immediately.</li>
        </ul>
        <p>Instead of interrupting every visit with a popup dialog, Almond Jobs enables these performance and personalization signals automatically on load unless you disable them at <a href="/privacy-choices" class="text-violet-600 underline font-semibold">Your Privacy Choices</a> or broadcast a browser Global Privacy Control signal. You may also clear or block cookies through your browser settings at any time.</p>
    </section>

    <section id="sec7" class="space-y-3 scroll-mt-20">
        <h2 class="text-base sm:text-lg font-black text-slate-900">7. Google Sign-In &amp; Third-Party Logins</h2>
        <div class="policy-short"><strong>In Short:</strong> If you sign in with Google, we request only your basic identity (name, email, avatar) under Google Limited Use protections.</div>
        <p>When authenticating via Google OAuth, we receive only your verified email address, display name, and profile avatar URL needed to create or match your Almond Jobs account. Almond Jobs adheres strictly to the Google API Services User Data Policy (including Limited Use rules): Google user data is never sold or transferred to third-party ad brokers.</p>
    </section>

    <section id="sec8" class="space-y-3 scroll-mt-20">
        <h2 class="text-base sm:text-lg font-black text-slate-900">8. International Data Transfers</h2>
        <div class="policy-short"><strong>In Short:</strong> PantherClaws Enterprises operates in India and uses global cloud providers; international transfers follow recognized safeguards like Standard Contractual Clauses.</div>
        <p>Almond Jobs is operated by PantherClaws Enterprises in India, with cloud authentication, CDN delivery, and compute infrastructure operating across India, the United States, and global regions. Where data transfers cross borders from the EEA, UK, or Switzerland, we rely on approved contractual safeguards such as European Commission Standard Contractual Clauses (and UK equivalents) with our cloud sub-processors.</p>
    </section>

    <section id="sec9" class="space-y-3 scroll-mt-20">
        <h2 class="text-base sm:text-lg font-black text-slate-900">9. Data Retention Timelines</h2>
        <div class="policy-short"><strong>In Short:</strong> Profile data stays while your account is active; operational analytics stay up to 24 months; Razorpay tax records follow statutory accounting rules.</div>
        <ul class="list-disc pl-5 space-y-1">
            <li><strong>Account, Resume &amp; Saved Jobs:</strong> Retained for the active life of your account until you delete your resume or execute self-serve account deletion.</li>
            <li><strong>Search Logs &amp; Web Analytics:</strong> Operational session telemetry and ad-attribution logs are retained for up to 24 months for trend analysis and fraud defense, then purged or aggregated.</li>
            <li><strong>Financial &amp; Tax Records:</strong> Razorpay order and invoice records are retained as mandated by Indian accounting and tax statutes (typically up to 7–8 years).</li>
        </ul>
    </section>

    <section id="sec10" class="space-y-3 scroll-mt-20">
        <h2 class="text-base sm:text-lg font-black text-slate-900">10. How We Keep Your Information Safe</h2>
        <div class="policy-short"><strong>In Short:</strong> We enforce HTTPS transport encryption, signed HttpOnly tokens, CSRF checks, sanitized exports, and access controls — though no internet system is 100% immune.</div>
        <p>We implement technical and organizational safeguards including TLS encryption in transit, signed authentication cookies with CSRF protection, strict filename/content validation on uploaded resumes, formula-injection sanitization in CSV exports, and BotShield rate limiting. Keep your password and email account confidential and access the Site from secure devices.</p>
    </section>

    <section id="sec11" class="space-y-3 scroll-mt-20">
        <h2 class="text-base sm:text-lg font-black text-slate-900">11. Minors (Under 18 Policy)</h2>
        <div class="policy-short"><strong>In Short:</strong> Almond Jobs is strictly for adults 18 and older.</div>
        <p>The Services are not directed to anyone under 18 years of age. We do not knowingly collect personal information from minors. If you believe someone under 18 has created an account or uploaded a resume, please email <a href="mailto:almondjobs.official@gmail.com" class="text-violet-600 underline font-semibold">almondjobs.official@gmail.com</a> and we will promptly terminate the account and purge the data.</p>
    </section>

    <section id="sec12" class="space-y-3 scroll-mt-20">
        <h2 class="text-base sm:text-lg font-black text-slate-900">12. Your Privacy Rights Globally</h2>
        <div class="policy-short"><strong>In Short:</strong> Regardless of where you live, you can access, correct, export, opt out of ad/analytics cookies, or permanently delete your account.</div>
        <ul class="list-disc pl-5 space-y-1">
            <li><strong>Edit &amp; Update:</strong> Modify your target role, locations, or resume directly inside your Account Settings or Profile preferences.</li>
            <li><strong>Delete Account (Right to Erasure):</strong> Trigger immediate self-serve deletion from your Account Profile modal (removing local and cloud Supabase Auth data) or request erasure via email.</li>
            <li><strong>Opt Out of Non-Essential Cookies &amp; Reminders:</strong> Disable Analytics and Advertising cookies anytime at <a href="/privacy-choices" class="text-violet-600 underline font-semibold">Your Privacy Choices</a>, or unsubscribe from optional reminder emails.</li>
        </ul>
    </section>

    <section id="sec13" class="space-y-3 scroll-mt-20">
        <h2 class="text-base sm:text-lg font-black text-slate-900">13. Global Privacy Control (GPC) &amp; Do-Not-Track</h2>
        <div class="policy-short"><strong>In Short:</strong> We automatically honor browser Global Privacy Control (GPC) opt-out signals on arrival.</div>
        <p>If your browser broadcasts a recognized <strong>Global Privacy Control (GPC)</strong> signal (<code>navigator.globalPrivacyControl</code>), Almond Jobs automatically treats it as a valid opt-out request for Analytics and Advertising/Personalization cookies for that browser, keeping tracking pixels off unless you explicitly re-enable them on <a href="/privacy-choices" class="text-violet-600 underline font-semibold">Your Privacy Choices</a>. Because no finalized industry standard exists for legacy Do-Not-Track ("DNT") headers, we rely on GPC and our interactive controls instead.</p>
    </section>

    <section id="sec14" class="space-y-3 scroll-mt-20">
        <h2 class="text-base sm:text-lg font-black text-slate-900">14. Regional Notices (India DPDP, EEA/UK GDPR, US State Privacy Laws)</h2>
        <div class="policy-short"><strong>In Short:</strong> We align with India's Digital Personal Data Protection (DPDP) Act, European GDPR rights, and California/US state "Do Not Sell or Share" opt-out rules.</div>
        <ul class="list-disc pl-5 space-y-1.5">
            <li><strong>India (DPDP Act, 2023):</strong> You may request access to a summary of personal data processed, correction/updating of inaccurate profile details, erasure of inactive account data, and grievance redressal with our Grievance Desk below.</li>
            <li><strong>EEA, UK &amp; Switzerland (GDPR / UK GDPR):</strong> We rely on <em>performance of a contract</em> (delivering accounts, matching, and Pro tools), <em>legitimate interests</em> (security, fraud prevention, product diagnostics, and first-party search analytics), <em>compliance with legal obligations</em> (billing/tax), and <em>consent / opt-out controls</em> where required. You may lodge a complaint with your local Data Protection Authority.</li>
            <li><strong>California &amp; Other US States (CCPA/CPRA "Do Not Sell or Share"):</strong> In the preceding 12 months, we collected identifiers (name, email, IP/cookie IDs), professional resume data, commercial billing history, approximate geolocation, and internet search/interaction telemetry. We <strong>never sell personal information for money</strong>. Using third-party ad measurement tags (Meta Pixel / Google Analytics) may be deemed "sharing" for cross-context behavioral advertising under state laws; you can opt out in one click without an account at <a href="/privacy-choices" class="text-violet-600 underline font-semibold">Your Privacy Choices</a> or by enabling GPC.</li>
        </ul>
    </section>

    <section id="sec15" class="space-y-3 scroll-mt-20">
        <h2 class="text-base sm:text-lg font-black text-slate-900">15. Updates, Grievance Desk &amp; Deletion Requests</h2>
        <p>We update this Privacy Policy whenever new features, integrations, or regulatory duties apply. Material revisions will be prominently noted with a refreshed "Last Updated" date.</p>
        <p>To submit an access, correction, appeal, deletion, or opt-out request (verification via your registered account email; standard response within 30&ndash;45 days), contact our Privacy &amp; Grievance Desk:</p>
        <div class="p-4 rounded-2xl bg-slate-50 border border-slate-200 text-xs text-slate-700 space-y-1">
            <p><strong>Privacy &amp; Grievance Officer — PantherClaws Enterprises (Almond Jobs)</strong></p>
            <p>153/1A, Kadai Veethi, Kalapatty, Coimbatore, Tamil Nadu &ndash; 641048, India</p>
            <p>Email: <a href="mailto:almondjobs.official@gmail.com" class="text-violet-600 underline font-semibold">almondjobs.official@gmail.com</a> (Subject: <code>Privacy Rights Request</code>) &bull; Legal: <a href="mailto:pantherclaws.enquiry@gmail.com" class="text-violet-600 underline font-semibold">pantherclaws.enquiry@gmail.com</a></p>
        </div>
    </section>
    """
    return _base_legal_layout(
        title="Privacy Policy",
        subtitle="How Almond Jobs (PantherClaws Enterprises) collects, uses, safeguards, and empowers control over your data.",
        content_html=content,
        canonical_path="/privacy",
    )


def render_privacy_choices_page() -> str:
    content = """
    <section class="space-y-4">
        <p class="text-slate-600 text-sm leading-relaxed">
            <strong>Almond Jobs never sells your personal information for money.</strong> Like most modern web platforms, essential, analytics, and personalization/advertising cookies operate automatically when you browse unless you turn them off or broadcast a browser <strong>Global Privacy Control (GPC)</strong> signal. Certain privacy laws treat sharing browser identifiers with advertising measurement partners as "sharing" — you can inspect or disable optional categories right here at any time, <strong>no account required</strong>.
        </p>

        <div id="gpcNoticeBox" class="hidden rounded-2xl bg-emerald-50 border border-emerald-200 px-4 py-3 text-xs text-emerald-900 font-semibold flex items-center gap-2">
            <span class="px-2 py-0.5 rounded-full bg-emerald-600 text-white text-[10px] font-extrabold uppercase">GPC Active</span>
            <span>Your browser is broadcasting a Global Privacy Control signal. Optional analytics and advertising sharing are opted out automatically unless you override below.</span>
        </div>

        <h2 class="text-base sm:text-lg font-black text-slate-900 pt-2">Cookies and Tracking</h2>

        <div class="rounded-2xl border border-slate-200 divide-y divide-slate-200 bg-white overflow-hidden">
            <!-- Necessary -->
            <div class="p-5 flex items-start justify-between gap-4">
                <div class="space-y-1">
                    <div class="font-bold text-slate-900 text-sm">Necessary</div>
                    <p class="text-xs text-slate-500">Required for the platform to work securely (authentication login tokens, CSRF protection, BotShield abuse defense, and saving these privacy preferences).</p>
                </div>
                <span class="shrink-0 text-xs font-bold text-slate-700 bg-slate-100 px-3 py-1 rounded-full">Always on</span>
            </div>

            <!-- Analytics -->
            <div class="p-5 flex items-start justify-between gap-4">
                <div class="space-y-1">
                    <div class="font-bold text-slate-900 text-sm">Analytics</div>
                    <p class="text-xs text-slate-500">Helps us understand how candidates use Almond Jobs (approximate city/region &amp; timezone detection, browser language, dwell time, search diagnostics, and Google Analytics 4).</p>
                </div>
                <label class="shrink-0 inline-flex items-center gap-2.5 cursor-pointer select-none">
                    <input id="prefToggleAnalytics" type="checkbox" checked class="sr-only almond-switch-input" onchange="updateChoiceLabel('prefAnalyticsLabel', this.checked)">
                    <span class="almond-switch-pill" aria-hidden="true"><span class="almond-switch-knob"></span></span>
                    <span id="prefAnalyticsLabel" class="text-xs font-bold text-emerald-700 w-16 text-right">Enabled</span>
                </label>
            </div>

            <!-- Advertising & Personalization -->
            <div class="p-5 flex items-start justify-between gap-4">
                <div class="space-y-1">
                    <div class="font-bold text-slate-900 text-sm">Advertising &amp; Personalization</div>
                    <p class="text-xs text-slate-500">Remembers your job-search interests (target roles &amp; preferred hubs), caches localized location hints, and lets advertising platforms (such as Meta) measure campaign performance. Turning this off opts you out of cross-context ad "sharing".</p>
                </div>
                <label class="shrink-0 inline-flex items-center gap-2.5 cursor-pointer select-none">
                    <input id="prefToggleAdvertising" type="checkbox" checked class="sr-only almond-switch-input" onchange="updateChoiceLabel('prefAdvertisingLabel', this.checked)">
                    <span class="almond-switch-pill" aria-hidden="true"><span class="almond-switch-knob"></span></span>
                    <span id="prefAdvertisingLabel" class="text-xs font-bold text-emerald-700 w-16 text-right">Enabled</span>
                </label>
            </div>
        </div>

        <div class="flex flex-wrap items-center gap-3 pt-2">
            <button id="savePrivacyPrefsBtn" type="button" onclick="savePrivacyChoices()" class="px-5 py-2.5 rounded-xl bg-slate-950 hover:bg-slate-800 text-white text-xs font-bold shadow-sm transition cursor-pointer">
                Save Cookie Preferences
            </button>
            <button id="disableOptionalPrefsBtn" type="button" onclick="setAllOptional(false)" class="px-4 py-2.5 rounded-xl border border-slate-300 hover:bg-slate-50 text-slate-800 text-xs font-semibold transition cursor-pointer">
                Disable Optional (Opt Out)
            </button>
            <button id="enableOptionalPrefsBtn" type="button" onclick="setAllOptional(true)" class="px-4 py-2.5 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-600 text-xs font-medium transition cursor-pointer">
                Enable All
            </button>
            <span id="privacySaveToast" class="hidden text-xs font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-3 py-1.5 rounded-lg"></span>
        </div>
    </section>

    <section class="space-y-3 pt-4 border-t border-slate-100">
        <h2 class="text-base sm:text-lg font-black text-slate-900">Browser Data Scope Transparency</h2>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
            <div class="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-1.5">
                <div class="font-bold text-slate-900">Signals Automatically Detected When Active</div>
                <ul class="list-disc pl-4 text-slate-600 space-y-1">
                    <li>Approximate city, region, country &amp; browser timezone</li>
                    <li>Preferred browser language, screen size &amp; device class</li>
                    <li>Referral source, UTM campaign parameters &amp; click IDs</li>
                    <li>On-site job-search roles &amp; preferred hub selections</li>
                </ul>
            </div>
            <div class="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-1.5">
                <div class="font-bold text-slate-900">What Cookies Never Access</div>
                <ul class="list-disc pl-4 text-slate-600 space-y-1">
                    <li>Your personal name from external Chrome/Google/LinkedIn sessions</li>
                    <li>Private browser passwords, bookmarks, or external site cookies</li>
                    <li>Uploaded resume contents or feedback text (never sent to ad networks)</li>
                </ul>
            </div>
        </div>
    </section>

    <section class="space-y-2 pt-4 border-t border-slate-100">
        <h2 class="text-base sm:text-lg font-black text-slate-900">Other Privacy Rights</h2>
        <p class="text-xs sm:text-sm text-slate-600">
            Depending on where you live, you may also access, correct, or permanently delete your account and resume data inside your Account Settings, or email <a href="mailto:almondjobs.official@gmail.com" class="text-violet-600 underline font-semibold">almondjobs.official@gmail.com</a> with any privacy request. For full details, see our <a href="/privacy" class="text-violet-600 underline font-semibold">Privacy Policy</a>.
        </p>
    </section>

    <script>
      function _getCookieVal(name) {
        try {
          const m = document.cookie.match(new RegExp("(?:^|; )" + name + "=([^;]+)"));
          return m && m[1] ? decodeURIComponent(m[1]) : "";
        } catch (_) { return ""; }
      }
      function _setCookieVal(name, val, days) {
        const sec = window.location.protocol === "https:" ? "; Secure" : "";
        document.cookie = name + "=" + encodeURIComponent(val) + "; max-age=" + (days * 86400) + "; path=/; SameSite=Lax" + sec;
      }
      function _delCookieVal(name) {
        document.cookie = name + "=; max-age=0; path=/; SameSite=Lax";
      }
      function updateChoiceLabel(labelId, checked) {
        const el = document.getElementById(labelId);
        if (!el) return;
        el.textContent = checked ? "Enabled" : "Disabled";
        el.className = "text-xs font-bold w-16 text-right " + (checked ? "text-emerald-700" : "text-slate-500");
      }
      function hydratePrivacyChoices() {
        const gpc = Boolean(navigator.globalPrivacyControl);
        if (gpc) document.getElementById("gpcNoticeBox")?.classList.remove("hidden");
        const manualOverride = _getCookieVal("almond_pref_override") === "manual";
        const consent = _getCookieVal("almond_cookie_consent").toLowerCase();
        const optOutConsent = ["declined", "essential", "opted_out"].includes(consent);
        let analyticsOn = _getCookieVal("almond_pref_analytics") !== "false" && !optOutConsent;
        let advOn = _getCookieVal("almond_pref_advertising") !== "false" && !optOutConsent;
        if (gpc && !manualOverride) {
          analyticsOn = false;
          advOn = false;
        }
        const aEl = document.getElementById("prefToggleAnalytics");
        const mEl = document.getElementById("prefToggleAdvertising");
        if (aEl) { aEl.checked = analyticsOn; updateChoiceLabel("prefAnalyticsLabel", analyticsOn); }
        if (mEl) { mEl.checked = advOn; updateChoiceLabel("prefAdvertisingLabel", advOn); }
      }
      async function savePrivacyChoices() {
        const aOn = Boolean(document.getElementById("prefToggleAnalytics")?.checked);
        const mOn = Boolean(document.getElementById("prefToggleAdvertising")?.checked);
        _setCookieVal("almond_pref_analytics", aOn ? "true" : "false", 180);
        _setCookieVal("almond_pref_advertising", mOn ? "true" : "false", 180);
        _setCookieVal("almond_pref_override", "manual", 180);
        const consentStatus = (aOn || mOn) ? "accepted" : "opted_out";
        _setCookieVal("almond_cookie_consent", consentStatus, 180);
        if (!aOn && !mOn) {
          _delCookieVal("almond_anon_id");
          _delCookieVal("almond_geo_location");
          _delCookieVal("almond_job_interest");
          try { localStorage.removeItem("almond_anon_id"); } catch (_) {}
        }
        try {
          await fetch("/api/telemetry/consent-context", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              consent_status: consentStatus,
              analytics_enabled: aOn,
              advertising_enabled: mOn,
              timezone: (Intl && Intl.DateTimeFormat) ? (Intl.DateTimeFormat().resolvedOptions().timeZone || "") : "",
              language: navigator.language || "",
              screen: (window.innerWidth || 0) + "x" + (window.innerHeight || 0),
              gpc_signal: Boolean(navigator.globalPrivacyControl),
            }),
          });
        } catch (_) {}
        const toast = document.getElementById("privacySaveToast");
        if (toast) {
          toast.textContent = (aOn || mOn) ? "Preferences saved (Enabled)" : "Opt-out saved for this browser";
          toast.classList.remove("hidden");
        }
      }
      function setAllOptional(enabled) {
        const aEl = document.getElementById("prefToggleAnalytics");
        const mEl = document.getElementById("prefToggleAdvertising");
        if (aEl) { aEl.checked = enabled; updateChoiceLabel("prefAnalyticsLabel", enabled); }
        if (mEl) { mEl.checked = enabled; updateChoiceLabel("prefAdvertisingLabel", enabled); }
        savePrivacyChoices();
      }
      document.addEventListener("DOMContentLoaded", hydratePrivacyChoices);
    </script>
    """
    return _base_legal_layout(
        title="Your Privacy Choices",
        subtitle="Manage analytics, job-interest personalization, and advertising cookies on this browser.",
        content_html=content,
        canonical_path="/privacy-choices",
        badge_text="Privacy & Cookie Controls",
    )


def render_refund_page() -> str:
    content = """
    <section class="space-y-3">
        <h2 class="text-base sm:text-lg font-black text-slate-900">1. Overview of Digital Services &amp; Voluntary Contributions</h2>
        <p><strong>PantherClaws Enterprises</strong> operates <strong>Almond Jobs</strong> (https://almondjobs.com), providing instant SaaS career intelligence tools, digital candidate technical dossiers, AI pitch and cover-letter optimization software, <strong>Almond Jobs Pro plans</strong> (1-Month, 3-Month, and 6-Month access tiers), and optional supporter contributions. Because digital SaaS features and application dossiers are provisioned instantaneously upon access, please review our refund and cancellation guidelines below.</p>
    </section>

    <section class="space-y-3">
        <h2 class="text-base sm:text-lg font-black text-slate-900">2. 7-Day Refund Policy for Technical Billing Issues</h2>
        <p>We are committed to fair and transparent transactions. You are eligible for a <strong>100% full refund</strong> under any of the following circumstances:</p>
        <ul class="list-disc pl-5 space-y-1">
            <li><strong>Duplicate Charges:</strong> You were billed more than once for a single order due to network timeouts or gateway anomalies.</li>
            <li><strong>Service Delivery Failure:</strong> Your account was charged by Razorpay, but Pro access was not activated within 24 hours.</li>
            <li><strong>Unauthorized Transactions:</strong> Documented unauthorized transaction reported promptly to our support desk.</li>
        </ul>
    </section>

    <section class="space-y-3">
        <h2 class="text-base sm:text-lg font-black text-slate-900">3. How to Request a Refund</h2>
        <p>To request a refund, please send an email to <a href="mailto:almondjobs.official@gmail.com" class="text-violet-600 underline font-semibold">almondjobs.official@gmail.com</a> within <strong>7 days</strong> of the transaction date with:</p>
        <ul class="list-disc pl-5 space-y-1">
            <li>Registered Email Address used during payment</li>
            <li>Razorpay Payment ID (e.g. <code>pay_XXXXXXXXXXXXXX</code>)</li>
            <li>Brief description of the issue encountered</li>
        </ul>
    </section>

    <section class="space-y-3">
        <h2 class="text-base sm:text-lg font-black text-slate-900">4. Refund Processing Timeline</h2>
        <p>Once approved, your refund will be initiated immediately through Razorpay and credited back to the <strong>original source of payment</strong> (Bank Account, UPI, Debit/Credit Card) within <strong>5 to 7 business days</strong>, depending on your bank's clearing cycle.</p>
    </section>

    <section class="space-y-3">
        <h2 class="text-base sm:text-lg font-black text-slate-900">5. Cancellation of Voluntary Support</h2>
        <p>Voluntary support contributions do not recur automatically and carry zero recurring obligations. Deleting your account inside Account Settings immediately stops future usage.</p>
    </section>
    """
    return _base_legal_layout(
        title="Cancellation & Refund Policy",
        subtitle="Transparent refund and billing dispute resolution guidelines.",
        content_html=content,
        canonical_path="/refund-policy",
    )


def render_contact_page() -> str:
    content = """
    <div class="grid grid-cols-1 md:grid-cols-2 gap-6 pb-4">
        <div class="p-6 rounded-2xl bg-slate-50 border border-slate-200 space-y-3">
            <h3 class="font-black text-slate-950 text-sm uppercase tracking-wider">Customer Support, Privacy &amp; Billing</h3>
            <p class="text-slate-600 text-xs leading-relaxed">For SaaS billing assistance, privacy rights requests, technical troubleshooting, or refund requests:</p>
            <div class="pt-2 space-y-1">
                <a href="mailto:almondjobs.official@gmail.com" class="inline-flex items-center gap-2 font-bold text-violet-700 hover:text-violet-900 text-sm">
                    <span>&#9993; almondjobs.official@gmail.com</span>
                </a>
                <p class="text-[11px] text-slate-500 mt-1">Average response time: 24&ndash;48 business hours &bull; Mon&ndash;Fri (9:00 AM &ndash; 6:00 PM IST)</p>
            </div>
        </div>

        <div class="p-6 rounded-2xl bg-slate-50 border border-slate-200 space-y-3">
            <h3 class="font-black text-slate-950 text-sm uppercase tracking-wider">Corporate &amp; Legal Compliance</h3>
            <p class="text-slate-600 text-xs leading-relaxed">For enterprise inquiries, parent entity verification, API access, or legal notices:</p>
            <div class="pt-2 space-y-1">
                <a href="mailto:pantherclaws.enquiry@gmail.com" class="inline-flex items-center gap-2 font-bold text-emerald-700 hover:text-emerald-900 text-sm">
                    <span>&#9993; pantherclaws.enquiry@gmail.com</span>
                </a>
                <p class="text-[11px] text-slate-500 mt-1">Parent Entity Desk &mdash; PantherClaws Enterprises</p>
            </div>
        </div>
    </div>

    <section class="space-y-3 pt-4 border-t border-slate-100">
        <h2 class="text-base sm:text-lg font-black text-slate-900">Platform Operating Details</h2>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs text-slate-700">
            <div>
                <p class="font-bold text-slate-900">Operating Entity:</p>
                <p class="text-slate-600">PantherClaws Enterprises (Sole Proprietorship)</p>
            </div>
            <div>
                <p class="font-bold text-slate-900">Registered Office Address:</p>
                <p class="text-slate-600">153/1A, Kadai Veethi, Kalapatty, Coimbatore, Tamil Nadu &ndash; 641048, India</p>
            </div>
            <div>
                <p class="font-bold text-slate-900">Support Desk Hours:</p>
                <p class="text-slate-600">Mon&ndash;Fri, 9:00 AM &ndash; 6:00 PM IST &bull; Electronic Support Desk</p>
            </div>
            <div>
                <p class="font-bold text-slate-900">Official SaaS Website:</p>
                <p class="text-slate-600"><a href="https://almondjobs.com" class="underline hover:text-violet-600">https://almondjobs.com</a></p>
            </div>
            <div>
                <p class="font-bold text-slate-900">Grievance &amp; Compliance Desk:</p>
                <p class="text-slate-600">
                    <a href="mailto:pantherclaws.enquiry@gmail.com" class="underline hover:text-violet-600">pantherclaws.enquiry@gmail.com</a> /
                    <a href="mailto:almondjobs.official@gmail.com" class="underline hover:text-violet-600">almondjobs.official@gmail.com</a>
                </p>
            </div>
        </div>
    </section>
    """
    return _base_legal_layout(
        title="Contact Us",
        subtitle="Official corporate support, privacy desk, and billing contact channels.",
        content_html=content,
        canonical_path="/contact",
    )
