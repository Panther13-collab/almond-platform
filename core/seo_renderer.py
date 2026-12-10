"""
Almond Jobs — Programmatic High-Intent SEO Landing Page Renderer
Renders high-speed, server-side HTML pages for Googlebot, Bingbot, and AI Search Crawlers.
Includes category-specific JSON-LD, BreadcrumbList, and live verified job listings.
"""

import html
from typing import List, Dict, Any, Optional
from core.curated_feeds import get_feed_data

BASE_URL = "https://almondjobs.com"

CATEGORY_DETAILS = {
    "remote-us-tech-jobs": {
        "title": "US & Remote Software Engineering Jobs 2026 — Direct Company Portals",
        "h1": "Direct US & North America Tech Openings",
        "description": "Apply directly to US startups and Fortune 500 engineering career pages (Greenhouse, Ashby, Lever, Workday) with 0% recruiter spread.",
        "keywords": "US tech jobs, remote US software engineer, direct company jobs USA, greenhouse US jobs, ashby US startups",
        "feed_fallback": "entrylevel"
    },
    "uk-software-engineer-jobs": {
        "title": "UK & London Software Engineering Jobs 2026 — Direct Corporate Feeds",
        "h1": "Direct UK & London Engineering & Product Openings",
        "description": "Direct corporate career portals across London, Manchester, Edinburgh, and UK remote teams with zero third-party agency spam.",
        "keywords": "UK software engineer jobs, London tech jobs direct, UK AI engineer, remote UK tech careers",
        "feed_fallback": "entrylevel"
    },
    "europe-tech-jobs": {
        "title": "Europe & EU Tech Jobs 2026 (Berlin, Amsterdam, Paris, Dublin)",
        "h1": "Direct European Union Tech & AI Openings",
        "description": "Verified direct engineering, AI/ML, and product portals across Germany, Netherlands, France, Ireland, Spain, Nordics, and remote EU.",
        "keywords": "Europe tech jobs, Berlin software engineer, Amsterdam tech jobs, Dublin tech careers, EU remote engineering",
        "feed_fallback": "aiml"
    },
    "canada-tech-jobs": {
        "title": "Canada Software & AI Engineering Jobs 2026 — Direct Portals",
        "h1": "Direct Canada Tech Openings (Toronto, Vancouver, Montreal)",
        "description": "Apply straight to Canadian corporate career gateways and North America remote roles with zero recruiter commission.",
        "keywords": "Canada software engineer jobs, Toronto tech jobs, Vancouver engineering careers, Canada remote tech",
        "feed_fallback": "entrylevel"
    },
    "singapore-tech-jobs": {
        "title": "Singapore & APAC Software & AI Jobs 2026 — Direct Enterprise Feeds",
        "h1": "Direct Singapore & APAC Enterprise Tech Openings",
        "description": "Explore verified fintech, cloud, AI/ML, and product roles across Singapore and APAC hubs direct from employer portals.",
        "keywords": "Singapore tech jobs, Singapore software engineer, APAC direct corporate jobs, fintech jobs Singapore",
        "feed_fallback": "aiml"
    },
    "australia-tech-jobs": {
        "title": "Australia Software & Engineering Jobs 2026 — Direct Portals",
        "h1": "Direct Australia Tech Openings (Sydney, Melbourne, Remote)",
        "description": "Direct corporate applications for software engineers, data scientists, and product teams across Australia.",
        "keywords": "Australia software engineer jobs, Sydney tech jobs, Melbourne software roles, remote Australia tech",
        "feed_fallback": "entrylevel"
    },
    "global-remote-engineering": {
        "title": "Global Remote Engineering Jobs 2026 — Work From Anywhere Direct",
        "h1": "Worldwide Work-From-Anywhere Direct Corporate Roles",
        "description": "Distributed engineering, AI/ML, product, and design positions hiring asynchronously across global time zones with zero recruiter spread.",
        "keywords": "global remote jobs, work from anywhere tech, worldwide remote software engineer, async remote engineering",
        "feed_fallback": "aiml"
    },
    "it-jobs": {
        "title": "IT Jobs 2026 — 3.3M+ Direct Enterprise Portals (0% Recruiter Spread)",
        "h1": "Direct IT & Information Technology Openings",
        "description": "Bypass recruiter gatekeepers. Ingesting live IT, software development, cloud, and systems engineering roles directly from enterprise career servers with zero agency spread.",
        "keywords": "IT jobs, information technology jobs, software jobs 2026, tech jobs direct company, IT career openings",
        "feed_fallback": "entrylevel"
    },
    "non-it-jobs": {
        "title": "Non-IT Jobs 2026 — Direct Corporate Career Openings (0% Recruiter Spread)",
        "h1": "Direct Non-IT & Corporate Management Openings",
        "description": "Explore verified non-IT career openings across Human Resources, Product Management, Finance, FP&A, Operations, and B2B Sales direct from enterprise career gateways.",
        "keywords": "non-IT jobs, non tech jobs in corporate, corporate office jobs, HR jobs, finance jobs, operations manager, sales jobs",
        "feed_fallback": "entrylevel"
    },
    "core-jobs": {
        "title": "Core Jobs 2026 — Mechanical, Electrical & Civil Engineering Direct Feeds",
        "h1": "Direct Core Engineering Openings",
        "description": "Verified core engineering positions across mechanical CAD design, robotics, electrical embedded systems, VLSI, and civil structural engineering with direct employer links.",
        "keywords": "core jobs, core engineering jobs 2026, mechanical core jobs, electrical engineering jobs, civil engineering vacancies, direct corporate engineering",
        "feed_fallback": "entrylevel"
    },
    "free-jobs": {
        "title": "Free Jobs & 100% Direct Application Career Portals (Zero Fees Guaranteed)",
        "h1": "100% Free Direct Application Job Portals",
        "description": "No hidden charges, zero registration fees, zero recruiter markups. Apply directly to verified Fortune 500 & high-growth startup career hubs for free.",
        "keywords": "free jobs, free job search site, free job application portal, 100% free job vacancies, apply to jobs for free, genuine free job vacancies without registration fee",
        "feed_fallback": "entrylevel"
    },
    "high-paying-jobs": {
        "title": "High-Paying Jobs 2026 — Premium IT, AI & Corporate Career Feeds",
        "h1": "Verified High-Paying & High CTC Career Openings",
        "description": "Target unadvertised high-paying software engineering, AI/ML leadership, product management, and corporate executive openings with verified compensation.",
        "keywords": "high-paying jobs, high salary IT jobs, highest paying tech careers, high CTC software jobs, premium engineering vacancies, career jobs",
        "feed_fallback": "aiml"
    },
    "career-jobs": {
        "title": "Career Jobs 2026 — Long-Term Corporate Growth Openings (0% Broker Cuts)",
        "h1": "High-Growth Enterprise Career Openings",
        "description": "Accelerate your career trajectory with direct enterprise positions at industry-leading technology, finance, and engineering organizations.",
        "keywords": "career jobs, best career opportunities 2026, long term corporate careers, high growth tech jobs, enterprise career hubs",
        "feed_fallback": "entrylevel"
    },
    "no-mediator-jobs": {
        "title": "No-Mediator Jobs — Direct Company Ingestion (0% Recruiter Spread)",
        "h1": "Direct Corporate Jobs Without Mediators or Agents",
        "description": "Say goodbye to placement agencies and middlemen. Apply directly to employer internal corporate career portals (Ashby, Greenhouse, Lever, Workday) with zero commission deductions.",
        "keywords": "no-mediator jobs, no consultancy jobs, jobs without consultancy, zero broker jobs, direct company hiring without consultants, genuine job vacancies without middleman",
        "feed_fallback": "entrylevel"
    },
    "no-consultancy-jobs": {
        "title": "Jobs Without Consultancy 2026 — 100% Direct Company Hiring",
        "h1": "Direct Company Hiring (Zero Consultancy Spread)",
        "description": "Stop dealing with consultancy registration fees and commission cuts. Ingest verified corporate openings directly from hiring managers and internal career servers.",
        "keywords": "jobs without consultancy, no consultancy jobs, zero consultancy job portal, direct company application portals, direct HR email jobs, direct corporate hiring",
        "feed_fallback": "entrylevel"
    },
    "service-jobs": {
        "title": "Service Jobs & Corporate Operations Careers 2026 | Almond Direct",
        "h1": "Corporate Service & Technical Operations Openings",
        "description": "Explore verified service operations, customer engineering, technical services, and enterprise solutions roles with direct application links.",
        "keywords": "service job, corporate service jobs, customer engineering vacancies, enterprise support roles, service sector careers",
        "feed_fallback": "entrylevel"
    },
    "hot-jobs": {
        "title": "Hot Jobs & Urgent Hiring Vacancies — Apply Direct Today",
        "h1": "Urgent Hiring & Hot Corporate Job Openings",
        "description": "Fast-track corporate vacancies with active hiring budgets. Apply today before listings are flooded on public job boards.",
        "keywords": "hot jobs, urgent hiring today, urgent requirement software developer, active hiring corporate jobs, fast track applications",
        "feed_fallback": "entrylevel"
    },
    "temporary-jobs": {
        "title": "Temporary & Fast-Track Contract Jobs 2026 — Direct Company Portals",
        "h1": "Temporary, Contract & Fast-Track Corporate Openings",
        "description": "Verified high-compensation contract, temporary, and contract-to-hire tech and business roles with direct corporate links.",
        "keywords": "temporary jobs, contract to hire jobs, tech contract roles, fast track temporary employment, temporary corporate vacancies",
        "feed_fallback": "entrylevel"
    },
    "naukri-alternative": {
        "title": "Naukri Alternative — Direct Corporate Feeds (Zero Recruiter Spam)",
        "h1": "The Modern Alternative to Naukri for Direct Enterprise Careers",
        "description": "Frustrated with recruiter spam, expired reposts, and consultancy calls on Naukri? Almond Jobs queries company career servers the exact second roles open.",
        "keywords": "Naukri alternative, Naukri jobs without consultancy, best site like Naukri without fake calls, bypass Naukri consultancies, direct company hiring alternative",
        "feed_fallback": "entrylevel"
    },
    "linkedin-jobs-alternative": {
        "title": "LinkedIn Jobs Alternative — Apply Before the 800-Applicant Swarm",
        "h1": "The Direct Corporate Alternative to LinkedIn Jobs",
        "description": "By the time a job appears on LinkedIn, 800+ people have already applied. Almond Jobs gives you unadvertised direct career access so you move first.",
        "keywords": "LinkedIn jobs alternative, apply to jobs before 800 applicants on LinkedIn, unadvertised jobs hidden from LinkedIn, best alternative to LinkedIn jobs",
        "feed_fallback": "entrylevel"
    },
    "smartrecruiters-direct-jobs": {
        "title": "SmartRecruiters Direct Jobs — Search Verified Enterprise Openings",
        "h1": "Direct SmartRecruiters Corporate Career Feeds",
        "description": "Instant real-time search across 45,000+ unlisted openings hosted on SmartRecruiters enterprise pipelines. Apply with 0% recruiter spread.",
        "keywords": "SmartRecruiters direct jobs, SmartRecruiters job search, companies hiring on SmartRecruiters, smartrecruiters portal",
        "feed_fallback": "entrylevel"
    },
    "greenhouse-direct-jobs": {
        "title": "Greenhouse Direct Jobs — Search boards.greenhouse.io Career Portals",
        "h1": "Direct Greenhouse Enterprise Career Openings",
        "description": "Search and apply directly to thousands of high-growth technology and enterprise companies hosting their career boards on Greenhouse.",
        "keywords": "Greenhouse direct corporate jobs, boards.greenhouse.io job listings, greenhouse software jobs, greenhouse tech openings",
        "feed_fallback": "entrylevel"
    },
    "lever-direct-jobs": {
        "title": "Lever Direct Jobs — Search jobs.lever.co Corporate Career Portals",
        "h1": "Direct Lever Corporate Career Openings",
        "description": "Verified direct corporate pipelines across top Silicon Valley and global tech companies using Lever enterprise portals.",
        "keywords": "Lever direct company jobs, jobs.lever.co enterprise directory, lever tech jobs, lever direct application",
        "feed_fallback": "entrylevel"
    },
    "workday-direct-jobs": {
        "title": "Workday Direct Jobs — Enterprise Fortune 500 Career Portals",
        "h1": "Direct Workday Enterprise Career Openings",
        "description": "Direct application pathways to Fortune 500 internal career gateways powered by Workday with tailored STAR application pitches.",
        "keywords": "Workday enterprise career portals, myworkdayjobs direct openings, workday enterprise jobs, workday direct application",
        "feed_fallback": "entrylevel"
    },
    "ashby-direct-jobs": {
        "title": "Ashby Direct Jobs — Search jobs.ashbyhq.com High-Growth Tech Roles",
        "h1": "Direct Ashby HQ Startup & Enterprise Career Openings",
        "description": "Direct links to top Y Combinator and tier-1 venture-backed startups hiring on Ashby HQ enterprise portals.",
        "keywords": "Ashby direct jobs, jobs.ashbyhq.com live openings, ashby tech jobs, YC startup hiring ashby",
        "feed_fallback": "aiml"
    },
    "almond-jobs": {
        "title": "Almond Jobs — 3,315,000+ Verified Direct Enterprise Job Openings (0% Recruiter Spread)",
        "h1": "Almond Jobs Official Enterprise Career Directory",
        "description": "Explore all verified Almond Jobs across IT, software engineering, AI/ML, core engineering, and corporate leadership with 0% recruiter spread and direct corporate company links.",
        "keywords": "almond jobs, Almond Jobs, almond job, Almond job, almondjobs, almondjob, find almond job, official almond jobs, direct company feeds, enterprise jobs",
        "feed_fallback": "entrylevel"
    },
    "almond-job": {
        "title": "Almond Job Search — Find Every Direct Corporate Opening (0% Recruiter Spread)",
        "h1": "Find Your Next Almond Job Direct from Employer Infrastructure",
        "description": "Search every direct Almond job opening ingested directly from company internal servers before public listing. Zero recruiters, zero ghost jobs.",
        "keywords": "almond job, Almond job, almond jobs, Almond Jobs, find almond job, search almond job, direct application portals",
        "feed_fallback": "entrylevel"
    },
    "software-engineer": {
        "title": "Software Engineer Jobs 2026 — 3.3M+ Direct Enterprise Portals (0% Recruiter Spread)",
        "h1": "Direct Software Engineering Openings",
        "description": "Bypass recruiter gatekeepers. Apply directly to unadvertised software engineer roles across Ashby, Greenhouse, Lever, and Workday with 0% headhunter markup.",
        "keywords": "software engineer jobs, direct company applications, greenhouse software jobs, lever tech jobs, bypass recruiters, 0% recruiter spread, high paying software roles, immediate joiners",
        "feed_fallback": "entrylevel"
    },
    "ai-ml-specialist": {
        "title": "AI/ML Specialist & LLM Engineering Jobs — 530+ Verified Direct Portals",
        "h1": "Verified AI & Machine Learning Openings",
        "description": "Discover unposted AI, Machine Learning, Deep Learning, and LLM engineering seats straight from internal corporate servers before public listing.",
        "keywords": "AI jobs, machine learning engineer, LLM engineer, PyTorch, generative AI jobs, remote AI jobs, bypass headhunters",
        "feed_fallback": "aiml"
    },
    "direct-internships-2026": {
        "title": "Direct Corporate Internships 2026 — 5,100+ Live Verified Student Portals",
        "h1": "Direct Corporate Internships (Zero Middlemen)",
        "description": "5,100+ direct corporate summer, winter, and off-cycle internships at top tech and enterprise firms. Apply straight to company career portals with 0% agency spam.",
        "keywords": "direct internships 2026, tech internships, summer internships, software engineering internships, paid internships, freshers hiring, college campus internships",
        "feed_fallback": "internships"
    },
    "entry-level-swe": {
        "title": "Entry-Level & New Grad Software Jobs — 3,100+ Direct Enterprise Seats",
        "h1": "Entry-Level & New Grad Career Portals",
        "description": "No prior experience barrier. Ingesting entry-level developer and junior software engineering roles the second they open.",
        "keywords": "entry level software engineer, new grad tech jobs, 2026 graduate hiring, junior developer jobs, freshers engineering roles",
        "feed_fallback": "entrylevel"
    },
    "immediate-joiners": {
        "title": "Immediate Joiner & 15-Day Notice Period Tech Jobs | Almond Direct Feeds",
        "h1": "Immediate Joining Direct Openings",
        "description": "Fast-track pipeline for candidates available immediately or on 15 days notice. Skip the 60-day resume queue and apply directly to hiring managers.",
        "keywords": "immediate joiner jobs, 15 days notice period jobs, urgent hiring tech, direct corporate hiring, immediate start software jobs",
        "feed_fallback": "entrylevel"
    },
    "product-manager": {
        "title": "Product Manager & APM Jobs 2026 — Direct Corporate Ingestion",
        "h1": "Direct Product Management Openings",
        "description": "Target unadvertised Product Manager, Technical PM, and Associate Product Manager seats at high-growth startups and tech giants.",
        "keywords": "product manager jobs, technical product manager, APM jobs, associate product manager, B2B product jobs",
        "feed_fallback": "entrylevel"
    },
    "ui-ux-designer": {
        "title": "UI/UX & Product Design Jobs — Direct Enterprise Postings",
        "h1": "Verified UI/UX & Design Portals",
        "description": "Explore direct corporate product design and UI/UX engineering openings without agency intermediaries.",
        "keywords": "UI UX designer jobs, product designer openings, Figma design jobs, direct company applications",
        "feed_fallback": "entrylevel"
    },
    "human-resources": {
        "title": "HR & Talent Acquisition Jobs — Direct Enterprise Portals",
        "h1": "Direct HR & People Operations Openings",
        "description": "Enterprise human resources, technical recruiting, and people operations roles straight from company servers.",
        "keywords": "HR jobs, talent acquisition jobs, people operations, technical recruiter jobs, human resources direct hiring",
        "feed_fallback": "entrylevel"
    },
    "financial-analyst": {
        "title": "Financial Analyst & Corporate Finance Jobs — Direct Corporate Feeds",
        "h1": "Direct Finance & FP&A Career Portals",
        "description": "High-growth financial analyst, FP&A, and corporate accounting openings. Direct applications with zero headhunter fees.",
        "keywords": "financial analyst jobs, FP&A roles, corporate finance jobs, investment analyst, direct hiring finance",
        "feed_fallback": "entrylevel"
    },
    "mechanical-engineer": {
        "title": "Mechanical Engineering Core Jobs 2026 — Direct Company Applications",
        "h1": "Core Mechanical Engineering Openings",
        "description": "Verified mechanical, CAD, robotics, and manufacturing engineering positions with direct corporate links.",
        "keywords": "mechanical engineer jobs, CAD design jobs, robotics engineering, core engineering jobs 2026, direct manufacturing jobs",
        "feed_fallback": "entrylevel"
    }
}

def render_category_page(slug: str) -> str:
    """Render a dedicated, high-speed SEO landing page."""
    meta = CATEGORY_DETAILS.get(slug, {
        "title": f"{slug.replace('-', ' ').title()} Jobs — 3.3M+ Direct Enterprise Portals",
        "h1": f"Direct {slug.replace('-', ' ').title()} Openings",
        "description": f"Explore direct {slug.replace('-', ' ')} job openings ingested directly from internal enterprise servers before public listing. Zero recruiters, zero ghost jobs.",
        "keywords": f"{slug.replace('-', ' ')} jobs, direct corporate applications, bypass headhunters, almond jobs",
        "feed_fallback": "entrylevel"
    })

    # Fetch live jobs to showcase real value
    feed_type = meta.get("feed_fallback", "entrylevel")
    raw_jobs = get_feed_data(feed_type)[:15]

    job_cards_html = []
    job_schema_items = []

    for idx, j in enumerate(raw_jobs, 1):
        role_esc = html.escape(str(j.get("role") or "Engineering Role"))
        company_esc = html.escape(str(j.get("company") or "Direct Employer"))
        loc_esc = html.escape(str(j.get("location") or "Remote / Hybrid"))
        url_esc = html.escape(str(j.get("url") or f"{BASE_URL}/"))
        date_str = html.escape(str(j.get("date_posted_str") or "Today"))
        provider = html.escape(str(j.get("provider") or "Direct Company").upper())

        job_cards_html.append(f"""
        <div class="p-5 rounded-2xl bg-white border border-slate-200 shadow-xs hover:border-violet-300 hover:shadow-md transition flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div class="space-y-1">
                <div class="flex items-center gap-2 flex-wrap text-xs">
                    <span class="font-black text-slate-900">{company_esc}</span>
                    <span class="px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-800 border border-emerald-200 font-bold uppercase text-[10px]">VERIFIED {provider}</span>
                    <span class="text-slate-400 text-[10px]">{date_str}</span>
                </div>
                <h3 class="text-base font-extrabold text-slate-950">{role_esc}</h3>
                <p class="text-xs text-slate-500 font-medium">📍 {loc_esc} &bull; 0% Recruiter Spread &bull; Instant Direct Application</p>
            </div>
            <a href="{url_esc}" target="_blank" rel="noopener noreferrer" class="px-4 py-2.5 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white font-black text-xs shadow-xs hover:scale-105 active:scale-95 transition flex items-center justify-center gap-1.5 shrink-0">
                <span>Direct Application Portal &rarr;</span>
            </a>
        </div>
        """)

        job_schema_items.append({
            "@type": "JobPosting",
            "title": j.get("role", "Software Engineer"),
            "description": f"Verified direct opening at {j.get('company', 'Employer')} with zero recruiter spread.",
            "datePosted": "2026-03-01",
            "employmentType": "FULL_TIME",
            "hiringOrganization": {
                "@type": "Organization",
                "name": j.get("company", "Employer"),
                "sameAs": "https://almondjobs.com"
            },
            "jobLocation": {
                "@type": "Place",
                "address": {
                    "@type": "PostalAddress",
                    "addressLocality": j.get("location", "Remote")
                }
            },
            "jobLocationType": "TELECOMMUTE",
            "applicantLocationRequirements": [
                {"@type": "Country", "name": "US"},
                {"@type": "Country", "name": "GB"},
                {"@type": "Country", "name": "CA"},
                {"@type": "Country", "name": "DE"},
                {"@type": "Country", "name": "SG"},
                {"@type": "Country", "name": "AU"},
                {"@type": "Country", "name": "IN"},
            ],
            "directApply": True
        })

    import json
    schema_json = json.dumps({
        "@context": "https://schema.org",
        "@graph": [
            {
                "@type": "WebSite",
                "@id": f"{BASE_URL}/#website",
                "url": BASE_URL,
                "name": "Almond Jobs",
                "disambiguatingDescription": "Almond Jobs (almondjobs.com) is an active enterprise direct corporate job search platform indexing 3,315,000+ live openings with zero recruiter spread, completely separate from agricultural almond farming.",
            },
            {
                "@type": "Organization",
                "@id": f"{BASE_URL}/#organization",
                "name": "PantherClaws Enterprises",
                "legalName": "PantherClaws Enterprises",
                "alternateName": ["Almond Jobs", "Almond Jobs Technologies"],
                "url": BASE_URL,
                "logo": f"{BASE_URL}/static/logo.png",
                "sameAs": [
                    "https://twitter.com/almondjobs",
                    "https://www.linkedin.com/company/almond-jobs"
                ],
                "description": "Almond Jobs is an active AI career discovery engine connecting job seekers directly to corporate career servers with 0% recruiter spread."
            },
            {
                "@type": "BreadcrumbList",
                "itemListElement": [
                    {"@type": "ListItem", "position": 1, "name": "Almond Jobs", "item": BASE_URL},
                    {"@type": "ListItem", "position": 2, "name": meta['h1'], "item": f"{BASE_URL}/jobs/{slug}"}
                ]
            },
            {
                "@type": "ItemList",
                "name": meta['h1'],
                "numberOfItems": len(raw_jobs),
                "itemListElement": [
                    {
                        "@type": "ListItem",
                        "position": i + 1,
                        "item": s
                    } for i, s in enumerate(job_schema_items)
                ]
            }
        ]
    })

    return f"""<!DOCTYPE html>
<html lang="en" class="scroll-smooth">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>{html.escape(meta['title'])}</title>
    <meta name="description" content="{html.escape(meta['description'])}">
    <meta name="keywords" content="{html.escape(meta['keywords'])}">
    <meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1">
    <link rel="canonical" href="{BASE_URL}/jobs/{slug}">
    <link rel="alternate" hreflang="x-default" href="{BASE_URL}/jobs/{slug}">
    <link rel="alternate" hreflang="en" href="{BASE_URL}/jobs/{slug}">
    
    <!-- OpenGraph & Twitter -->
    <meta property="og:title" content="{html.escape(meta['title'])}">
    <meta property="og:description" content="{html.escape(meta['description'])}">
    <meta property="og:url" content="{BASE_URL}/jobs/{slug}">
    <meta property="og:type" content="website">
    <meta property="og:image" content="{BASE_URL}/static/almond_explainer_poster.jpg">
    <meta name="twitter:card" content="summary_large_image">
    <meta name="twitter:title" content="{html.escape(meta['title'])}">
    <meta name="twitter:description" content="{html.escape(meta['description'])}">
    
    <link rel="icon" type="image/x-icon" href="/favicon.ico?v=4">
    <script src="/static/tailwind-cdn.js"></script>
    <link href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;600;700;800;900&display=swap" rel="stylesheet">
    <style>body {{ font-family: 'Plus Jakarta Sans', sans-serif; }}</style>
    
    <!-- Rich Structured Data for Google Jobs -->
    <script type="application/ld+json">
    {schema_json}
    </script>
</head>
<body class="bg-stone-50 text-slate-900 min-h-screen flex flex-col justify-between antialiased">

    <!-- Top Navigation Bar -->
    <header class="w-full bg-white/95 backdrop-blur-md border-b border-slate-200 sticky top-0 z-40 px-4 sm:px-8 py-3.5">
        <div class="max-w-6xl mx-auto flex items-center justify-between">
            <a href="/" class="flex items-center gap-2.5">
                <img src="/static/logo.png" alt="Almond Jobs Logo" class="w-7 h-7 object-contain">
                <span class="font-black text-lg tracking-tight text-slate-950">Almond<span class="text-violet-600">Jobs</span></span>
            </a>
            <div class="flex items-center gap-3">
                <a href="/" class="px-5 py-2 rounded-full bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 text-white font-bold text-xs shadow-md transition">
                    Launch Career Engine &rarr;
                </a>
            </div>
        </div>
    </header>

    <!-- Main Content -->
    <main class="max-w-5xl mx-auto px-4 sm:px-6 py-10 w-full flex-1">
        
        <!-- Header Banner -->
        <div class="text-center max-w-3xl mx-auto mb-10">
            <div class="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold mb-3">
                <span class="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
                <span>3.3M+ Direct Enterprise Live Feeds</span>
            </div>
            <h1 class="text-3xl sm:text-5xl font-black text-slate-950 tracking-tight mb-4">
                {html.escape(meta['h1'])}
            </h1>
            <p class="text-slate-600 text-sm sm:text-base leading-relaxed mb-6">
                {html.escape(meta['description'])}
            </p>
            <div class="flex items-center justify-center gap-3 flex-wrap">
                <a href="/" class="px-6 py-3 rounded-full bg-gradient-to-r from-violet-600 to-indigo-600 text-white font-black text-xs sm:text-sm shadow-lg hover:scale-105 active:scale-95 transition">
                    Upload Resume & Match 3.3M+ Openings &rarr;
                </a>
            </div>
        </div>

        <!-- Featured Job Feed List -->
        <div class="space-y-3.5 mb-12">
            {''.join(job_cards_html)}
        </div>

        <!-- Direct Ingestion Guarantees Banner -->
        <div class="p-6 rounded-3xl bg-white border border-slate-200 shadow-sm grid grid-cols-1 md:grid-cols-3 gap-6 text-center mb-10">
            <div>
                <span class="text-2xl font-black text-violet-600 block mb-1">0%</span>
                <span class="text-xs font-black uppercase text-slate-900 block">Recruiter Spread</span>
                <span class="text-xs text-slate-500">Apply directly on internal company servers. No third-party middlemen cut.</span>
            </div>
            <div>
                <span class="text-2xl font-black text-emerald-600 block mb-1">Seconds</span>
                <span class="text-xs font-black uppercase text-slate-900 block">From Opening</span>
                <span class="text-xs text-slate-500">Ingested from internal company servers the moment they open, days before LinkedIn.</span>
            </div>
            <div>
                <span class="text-2xl font-black text-indigo-600 block mb-1">100% Free</span>
                <span class="text-xs font-black uppercase text-slate-900 block">Direct Links</span>
                <span class="text-xs text-slate-500">All direct application links are verified official portals for job seekers.</span>
            </div>
        </div>

        <!-- 4-Column High-Intent Category Directory Grid -->
        <div class="mt-8 pt-8 border-t border-slate-200">
            <h3 class="text-sm font-black uppercase tracking-wider text-slate-900 mb-6 flex items-center gap-2">
                <span class="w-2 h-2 rounded-full bg-emerald-500"></span>
                <span>Explore All Direct Career Portals</span>
            </h3>
            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6 text-xs mb-8">
                <div class="space-y-1.5">
                    <h4 class="font-black text-slate-900 uppercase text-[11px] pb-1 border-b border-slate-200">Direct Tech Portals</h4>
                    <ul class="space-y-1 text-slate-600">
                        <li><a href="/jobs/software-engineer" class="hover:text-violet-600 transition">Software Engineer Jobs</a></li>
                        <li><a href="/jobs/full-stack-developer" class="hover:text-violet-600 transition">Full Stack Developer</a></li>
                        <li><a href="/jobs/backend-engineer" class="hover:text-violet-600 transition">Backend Engineer</a></li>
                        <li><a href="/jobs/frontend-engineer" class="hover:text-violet-600 transition">Frontend Engineer</a></li>
                        <li><a href="/jobs/ai-ml-specialist" class="hover:text-violet-600 font-bold transition">AI/ML Specialist</a></li>
                        <li><a href="/jobs/machine-learning-engineer" class="hover:text-violet-600 transition">Machine Learning Engineer</a></li>
                        <li><a href="/jobs/data-scientist" class="hover:text-violet-600 transition">Data Scientist</a></li>
                        <li><a href="/jobs/devops-engineer" class="hover:text-violet-600 transition">DevOps & Cloud</a></li>
                    </ul>
                </div>
                <div class="space-y-1.5">
                    <h4 class="font-black text-slate-900 uppercase text-[11px] pb-1 border-b border-slate-200">Non-IT & Leadership</h4>
                    <ul class="space-y-1 text-slate-600">
                        <li><a href="/jobs/product-manager" class="hover:text-violet-600 transition">Product Manager</a></li>
                        <li><a href="/jobs/associate-product-manager" class="hover:text-violet-600 transition">Associate PM (APM)</a></li>
                        <li><a href="/jobs/ui-ux-designer" class="hover:text-violet-600 transition">UI/UX Product Designer</a></li>
                        <li><a href="/jobs/human-resources" class="hover:text-violet-600 font-bold transition">Human Resources</a></li>
                        <li><a href="/jobs/financial-analyst" class="hover:text-violet-600 transition">Financial Analyst</a></li>
                        <li><a href="/jobs/marketing-manager" class="hover:text-violet-600 transition">Growth & Marketing</a></li>
                        <li><a href="/jobs/sales-executive" class="hover:text-violet-600 transition">Enterprise Sales</a></li>
                        <li><a href="/jobs/operations-manager" class="hover:text-violet-600 transition">Operations & Strategy</a></li>
                    </ul>
                </div>
                <div class="space-y-1.5">
                    <h4 class="font-black text-slate-900 uppercase text-[11px] pb-1 border-b border-slate-200">Core & Urgency</h4>
                    <ul class="space-y-1 text-slate-600">
                        <li><a href="/jobs/mechanical-engineer" class="hover:text-violet-600 transition">Mechanical Engineering</a></li>
                        <li><a href="/jobs/electrical-engineer" class="hover:text-violet-600 transition">Electrical Engineering</a></li>
                        <li><a href="/jobs/civil-engineer" class="hover:text-violet-600 transition">Civil Engineering</a></li>
                        <li><a href="/jobs/direct-internships-2026" class="hover:text-violet-600 font-bold text-emerald-700 transition">Direct Internships (5,100+)</a></li>
                        <li><a href="/jobs/entry-level-swe" class="hover:text-violet-600 font-bold text-indigo-700 transition">Entry-Level & New Grad</a></li>
                        <li><a href="/jobs/freshers-hiring-2026" class="hover:text-violet-600 transition">Freshers 2026</a></li>
                        <li><a href="/jobs/immediate-joiners" class="hover:text-violet-600 font-bold text-amber-700 transition">Immediate Joiners</a></li>
                        <li><a href="/jobs/15-days-notice-jobs" class="hover:text-violet-600 transition">15 Days Notice Period</a></li>
                    </ul>
                </div>
                <div class="space-y-1.5">
                    <h4 class="font-black text-slate-900 uppercase text-[11px] pb-1 border-b border-slate-200">Direct Company Portals</h4>
                    <ul class="space-y-1 text-slate-600">
                        <li><a href="/jobs/greenhouse-direct-jobs" class="hover:text-violet-600 transition">Greenhouse Direct Jobs</a></li>
                        <li><a href="/jobs/lever-direct-jobs" class="hover:text-violet-600 transition">Lever Direct Jobs</a></li>
                        <li><a href="/jobs/ashby-direct-jobs" class="hover:text-violet-600 transition">Ashby HQ Direct Jobs</a></li>
                        <li><a href="/jobs/workday-direct-jobs" class="hover:text-violet-600 transition">Workday Enterprise Portals</a></li>
                        <li><a href="/jobs/founder-direct-jobs" class="hover:text-violet-600 transition">YC Founder Direct</a></li>
                        <li><a href="/jobs/remote-tech-jobs" class="hover:text-violet-600 transition">Remote Tech Jobs</a></li>
                    </ul>
                </div>
            </div>
        </div>

    </main>

    <!-- Footer -->
    <footer class="w-full bg-white border-t border-slate-200 py-8 px-4 text-center text-xs text-slate-500">
        <div class="max-w-6xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-4">
            <div class="text-left">
                <p class="font-bold text-slate-700">&copy; 2026 Almond Jobs &mdash; Operated by PantherClaws Enterprises. Direct Enterprise Job Ingestion Network.</p>
                <p class="text-[11px] text-slate-400 mt-0.5">Almond Jobs (almondjobs.com) connects candidates directly to enterprise career portals with 0% recruiter markup. Not affiliated with agricultural farming.</p>
            </div>
            <div class="flex items-center gap-4 shrink-0">
                <a href="/" class="hover:text-violet-600 transition font-bold">Home</a>
                <a href="/feed/internships" class="hover:text-violet-600 transition font-bold">Internships</a>
                <a href="/feed/aiml" class="hover:text-violet-600 transition font-bold">AI/ML Directory</a>
                <a href="/feed/entrylevel" class="hover:text-violet-600 transition font-bold">Entry-Level</a>
                <a href="/sitemap.xml" class="hover:text-violet-600 transition font-bold">Sitemap</a>
            </div>
        </div>
    </footer>

</body>
</html>
"""
