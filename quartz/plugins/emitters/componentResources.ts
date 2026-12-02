import { createHash } from "crypto"
import { FullSlug, joinSegments } from "../../util/path"
import { QuartzEmitterPlugin } from "../types"

// @ts-ignore
import spaRouterScript from "../../components/scripts/spa.inline"
// @ts-ignore
import popoverScript from "../../components/scripts/popover.inline"
// @ts-ignore
import cardClickScript from "../../components/scripts/cardClick.inline"
import baseStyles from "../../styles/base.scss"
import customStyles from "../../styles/custom.scss"
import popoverStyle from "../../components/styles/popover.scss"
import { BuildCtx } from "../../util/ctx"
import { QuartzComponent } from "../../components/types"
import { normalizeResource } from "../../util/resources"
import { componentRegistry } from "../../components/registry"
import {
  googleFontHref,
  googleFontSubsetHref,
  joinStyles,
  processGoogleFonts,
} from "../../util/theme"
import { Features, transform } from "lightningcss"
import { transform as transpile } from "esbuild"
import { write } from "./helpers"

function hashContent(content: string | Buffer): string {
  return createHash("sha256").update(content).digest("hex").slice(0, 8)
}

type ComponentResources = {
  css: string[]
  beforeDOMLoaded: string[]
  afterDOMLoaded: string[]
  componentCssStrings: Set<string>
}

function getComponentResources(ctx: BuildCtx): ComponentResources {
  const allComponents: Set<QuartzComponent> = new Set()

  for (const emitter of ctx.cfg.plugins.emitters) {
    const components = emitter.getQuartzComponents?.(ctx) ?? []
    for (const component of components) {
      allComponents.add(component)
    }
  }

  for (const component of componentRegistry.getAllComponents()) {
    allComponents.add(component)
  }

  const componentResources = {
    css: new Set<string>(),
    beforeDOMLoaded: new Set<string>(),
    afterDOMLoaded: new Set<string>(),
  }

  for (const component of allComponents) {
    const { css, beforeDOMLoaded, afterDOMLoaded } = component
    for (const c of normalizeResource(css)) componentResources.css.add(c)
    for (const b of normalizeResource(beforeDOMLoaded)) componentResources.beforeDOMLoaded.add(b)
    for (const a of normalizeResource(afterDOMLoaded)) componentResources.afterDOMLoaded.add(a)
  }

  return {
    css: [...componentResources.css],
    beforeDOMLoaded: [...componentResources.beforeDOMLoaded],
    afterDOMLoaded: [...componentResources.afterDOMLoaded],
    componentCssStrings: new Set(componentResources.css),
  }
}

async function joinScripts(scripts: string[]): Promise<string> {
  // wrap with iife to prevent scope collision
  const script = scripts.map((script) => `(function () {${script}})();`).join("\n")

  // minify with esbuild
  const res = await transpile(script, {
    minify: true,
  })

  return res.code
}

function addGlobalPageResources(ctx: BuildCtx, componentResources: ComponentResources) {
  const cfg = ctx.cfg.configuration

  // whole-card click on folder/tag listing rows
  componentResources.afterDOMLoaded.push(cardClickScript)

  // popovers
  if (cfg.enablePopovers) {
    componentResources.afterDOMLoaded.push(popoverScript)
    componentResources.css.push(popoverStyle)
  }

  if (cfg.analytics?.provider === "google") {
    const tagId = cfg.analytics.tagId
    componentResources.afterDOMLoaded.push(`
      const gtagScript = document.createElement('script');
      gtagScript.src = 'https://www.googletagmanager.com/gtag/js?id=${tagId}';
      gtagScript.defer = true;
      gtagScript.onload = () => {
        window.dataLayer = window.dataLayer || [];
        function gtag() {
          dataLayer.push(arguments);
        }
        gtag('js', new Date());
        gtag('config', '${tagId}', { send_page_view: false });
        gtag('event', 'page_view', { page_title: document.title, page_location: location.href });
        document.addEventListener('nav', () => {
          gtag('event', 'page_view', { page_title: document.title, page_location: location.href });
        });
      };
      
      document.head.appendChild(gtagScript);
    `)
  } else if (cfg.analytics?.provider === "plausible") {
    const plausibleHost = cfg.analytics.host ?? "https://plausible.io"
    componentResources.afterDOMLoaded.push(`
      const plausibleScript = document.createElement('script');
      plausibleScript.src = '${plausibleHost}/js/script.manual.js';
      plausibleScript.setAttribute('data-domain', location.hostname);
      plausibleScript.defer = true;
      plausibleScript.onload = () => {
        window.plausible = window.plausible || function () { (window.plausible.q = window.plausible.q || []).push(arguments); };
        plausible('pageview');
        document.addEventListener('nav', () => {
          plausible('pageview');
        });
      };

      document.head.appendChild(plausibleScript);
    `)
  } else if (cfg.analytics?.provider === "umami") {
    componentResources.afterDOMLoaded.push(`
      const umamiScript = document.createElement("script");
      umamiScript.src = "${cfg.analytics.host ?? "https://analytics.umami.is"}/script.js";
      umamiScript.setAttribute("data-website-id", "${cfg.analytics.websiteId}");
      umamiScript.setAttribute("data-auto-track", "true");
      umamiScript.defer = true;

      document.head.appendChild(umamiScript);
    `)
  } else if (cfg.analytics?.provider === "goatcounter") {
    componentResources.afterDOMLoaded.push(`
      const goatcounterScriptPre = document.createElement('script');
      goatcounterScriptPre.textContent = \`
        window.goatcounter = { no_onload: true };
      \`;
      document.head.appendChild(goatcounterScriptPre);

      const endpoint = "https://${cfg.analytics.websiteId}.${cfg.analytics.host ?? "goatcounter.com"}/count";
      const goatcounterScript = document.createElement('script');
      goatcounterScript.src = "${cfg.analytics.scriptSrc ?? "https://gc.zgo.at/count.js"}";
      goatcounterScript.defer = true;
      goatcounterScript.setAttribute('data-goatcounter', endpoint);
      goatcounterScript.onload = () => {
        window.goatcounter.endpoint = endpoint;
        goatcounter.count({ path: location.pathname });
        document.addEventListener('nav', () => {
          goatcounter.count({ path: location.pathname });
        });
      };

      document.head.appendChild(goatcounterScript);
    `)
  } else if (cfg.analytics?.provider === "posthog") {
    componentResources.afterDOMLoaded.push(`
      const posthogScript = document.createElement("script");
      posthogScript.innerHTML= \`!function(t,e){var o,n,p,r;e.__SV||(window.posthog=e,e._i=[],e.init=function(i,s,a){function g(t,e){var o=e.split(".");2==o.length&&(t=t[o[0]],e=o[1]),t[e]=function(){t.push([e].concat(Array.prototype.slice.call(arguments,0)))}}(p=t.createElement("script")).type="text/javascript",p.async=!0,p.src=s.api_host+"/static/array.js",(r=t.getElementsByTagName("script")[0]).parentNode.insertBefore(p,r);var u=e;for(void 0!==a?u=e[a]=[]:a="posthog",u.people=u.people||[],u.toString=function(t){var e="posthog";return"posthog"!==a&&(e+="."+a),t||(e+=" (stub)"),e},u.people.toString=function(){return u.toString(1)+".people (stub)"},o="capture identify alias people.set people.set_once set_config register register_once unregister opt_out_capturing has_opted_out_capturing opt_in_capturing reset isFeatureEnabled onFeatureFlags getFeatureFlag getFeatureFlagPayload reloadFeatureFlags group updateEarlyAccessFeatureEnrollment getEarlyAccessFeatures getActiveMatchingSurveys getSurveys onSessionId".split(" "),n=0;n<o.length;n++)g(u,o[n]);e._i.push([i,s,a])},e.__SV=1)}(document,window.posthog||[]);
      posthog.init('${cfg.analytics.apiKey}', {
        api_host: '${cfg.analytics.host ?? "https://app.posthog.com"}',
        capture_pageview: false,
      });
      document.addEventListener('nav', () => {
        posthog.capture('$pageview', { path: location.pathname });
      })\`

      document.head.appendChild(posthogScript);
    `)
  } else if (cfg.analytics?.provider === "tinylytics") {
    const siteId = cfg.analytics.siteId
    componentResources.afterDOMLoaded.push(`
      const tinylyticsScript = document.createElement('script');
      tinylyticsScript.src = 'https://tinylytics.app/embed/${siteId}.js?spa';
      tinylyticsScript.defer = true;
      tinylyticsScript.onload = () => {
        window.tinylytics.triggerUpdate();
        document.addEventListener('nav', () => {
          window.tinylytics.triggerUpdate();
        });
      };
      
      document.head.appendChild(tinylyticsScript);
    `)
  } else if (cfg.analytics?.provider === "cabin") {
    componentResources.afterDOMLoaded.push(`
      const cabinScript = document.createElement("script")
      cabinScript.src = "${cfg.analytics.host ?? "https://scripts.withcabin.com"}/hello.js"
      cabinScript.defer = true
      document.head.appendChild(cabinScript)
    `)
  } else if (cfg.analytics?.provider === "clarity") {
    componentResources.afterDOMLoaded.push(`
      const clarityScript = document.createElement("script")
      clarityScript.innerHTML= \`(function(c,l,a,r,i,t,y){c[a]=c[a]||function(){(c[a].q=c[a].q||[]).push(arguments)};
      t=l.createElement(r);t.defer=1;t.src="https://www.clarity.ms/tag/"+i;
      y=l.getElementsByTagName(r)[0];y.parentNode.insertBefore(t,y);
      })(window, document, "clarity", "script", "${cfg.analytics.projectId}");\`
      document.head.appendChild(clarityScript)
    `)
  } else if (cfg.analytics?.provider === "matomo") {
    componentResources.afterDOMLoaded.push(`
      const matomoScript = document.createElement("script");
      matomoScript.innerHTML = \`
      let _paq = window._paq = window._paq || [];

      // Track SPA navigation
      // https://developer.matomo.org/guides/spa-tracking
      document.addEventListener("nav", () => {
        _paq.push(['setCustomUrl', location.pathname]);
        _paq.push(['setDocumentTitle', document.title]);
        _paq.push(['trackPageView']);
      });

      _paq.push(['trackPageView']);
      _paq.push(['enableLinkTracking']);
      (function() {
        const u="//${cfg.analytics.host}/";
        _paq.push(['setTrackerUrl', u+'matomo.php']);
        _paq.push(['setSiteId', ${cfg.analytics.siteId}]);
        const d=document, g=d.createElement('script'), s=d.getElementsByTagName
('script')[0];
        g.type='text/javascript'; g.async=true; g.src=u+'matomo.js'; s.parentNode.insertBefore(g,s);
      })();
      \`
      document.head.appendChild(matomoScript);
    `)
  } else if (cfg.analytics?.provider === "vercel") {
    /**
     * script from {@link https://vercel.com/docs/analytics/quickstart?framework=html#add-the-script-tag-to-your-site|Vercel Docs}
     */
    componentResources.beforeDOMLoaded.push(`
      window.va = window.va || function () { (window.vaq = window.vaq || []).push(arguments); };
    `)
    componentResources.afterDOMLoaded.push(`
      const vercelInsightsScript = document.createElement("script")
      vercelInsightsScript.src = "/_vercel/insights/script.js"
      vercelInsightsScript.defer = true
      document.head.appendChild(vercelInsightsScript)
    `)
  } else if (cfg.analytics?.provider === "rybbit") {
    componentResources.afterDOMLoaded.push(`
      const rybbitScript = document.createElement("script");
      rybbitScript.src = "${cfg.analytics.host ?? "https://app.rybbit.io"}/api/script.js";
      rybbitScript.setAttribute("data-site-id", "${cfg.analytics.siteId}");
      rybbitScript.async = true;
      rybbitScript.defer = true;

      document.head.appendChild(rybbitScript);
    `)
  }

  // --- Static-file launchers (custom) ---------------------------------------
  // Any page containing an element with data-static-redirect="/static/<file>"
  // sends the browser straight to that raw file. This lets standalone apps or
  // games dropped into quartz/static open full-screen directly from the menu,
  // while keeping smooth SPA navigation everywhere else. Pushed before the SPA
  // router so its "nav" listener is registered before the first nav fires.
  //
  // Exception: arriving via the "Random page" button (?random in the URL) never
  // auto-launches. The stub is turned into a landing page with a launch button,
  // so a random pick can't drop the visitor straight into a game or tool.
  componentResources.afterDOMLoaded.push(`
    function quartzStaticRedirect() {
      const el = document.querySelector("[data-static-redirect]")
      if (!el) return
      const target = el.getAttribute("data-static-redirect")
      if (!target) return
      if (new URLSearchParams(window.location.search).has("random")) {
        quartzStaticLanding(el)
        return
      }
      window.location.replace(target)
    }
    function quartzStaticLanding(el) {
      const p = el.closest("p")
      if (!p || p.classList.contains("static-landing")) return
      const titleEl = document.querySelector(".article-title")
      const name = (titleEl && titleEl.textContent.trim()) || "it"
      const isGame = window.location.pathname.startsWith("/games/")
      el.textContent = "\u25B6 " + (isGame ? "Play " : "Open ") + name
      el.classList.add("static-launch-btn")
      p.replaceChildren(el)
      p.classList.add("static-landing")
    }
    document.addEventListener("nav", quartzStaticRedirect)
    quartzStaticRedirect()
  `)
  // --------------------------------------------------------------------------

  // --- Explorer extras (custom): collapse the file tree by default and add a
  // --- "Random page" button inside it. Keeps navigation one click away rather
  // --- than a permanently-open tree.
  componentResources.afterDOMLoaded.push(`
    async function quartzRandomPage() {
      try {
        const res = await fetch("/static/contentIndex.json")
        const idx = await res.json()
        const slugs = Object.keys(idx).filter(
          (s) => s !== "index" && !s.endsWith("/index") && !s.startsWith("tags/"),
        )
        if (!slugs.length) return
        const slug = slugs[Math.floor(Math.random() * slugs.length)]
        window.location.href = "/" + slug + "?random"
      } catch (e) {
        console.error("[random-page]", e)
      }
    }
    function quartzExplorerExtras() {
      document.querySelectorAll(".explorer-content").forEach((content) => {
        if (content.querySelector(".random-page-btn")) return
        const b = document.createElement("button")
        b.className = "random-page-btn"
        b.type = "button"
        b.textContent = "\\u{1F3B2} Random page"
        b.addEventListener("click", quartzRandomPage)
        content.prepend(b)
      })
    }
    // On the HOME page only, the explorer is a slide-over drawer: start it
    // closed, and close it when clicking outside. Other pages keep the tree open.
    function quartzIsHome() { return !!document.querySelector(".home-splash") }
    function quartzCloseDrawer() {
      if (!quartzIsHome()) return
      document.querySelectorAll(".explorer:not(.collapsed)").forEach((exp) => {
        exp.classList.add("collapsed")
        const t = exp.querySelector(".desktop-explorer")
        if (t) t.setAttribute("aria-expanded", "false")
      })
    }
    document.addEventListener("click", (e) => {
      if (!quartzIsHome()) return
      // Ignore clicks on the explorer/toggle itself; only close when clicking away.
      if (e.target.closest && e.target.closest(".explorer")) return
      document.querySelectorAll(".explorer:not(.collapsed)").forEach((exp) => {
        exp.classList.add("collapsed")
      })
    })
    document.addEventListener("nav", () => { quartzExplorerExtras(); quartzCloseDrawer() })
    quartzExplorerExtras(); quartzCloseDrawer()
  `)
  // --------------------------------------------------------------------------

  // --- Explorer auto-collapse (custom): the file tree should always open ONLY
  // --- the path to the current page and keep every other folder collapsed,
  // --- resetting on each navigation. The explorer reads its open/closed state
  // --- from localStorage("fileTree") at the top of every "nav" render (before
  // --- it awaits data), so clearing that key on load and before each SPA
  // --- navigation makes the tree fall back to "collapsed except current path".
  // --- Manual folder toggles still work within a page; they reset on nav.
  componentResources.afterDOMLoaded.push(`
    function quartzResetTree() { try { localStorage.removeItem("fileTree") } catch (e) {} }
    quartzResetTree()
    document.addEventListener("prenav", quartzResetTree)
  `)
  // --------------------------------------------------------------------------

  // --- Reading Room whimsy (custom): a subtle pointer-tilt on the home cards.
  componentResources.afterDOMLoaded.push(`
    if (!window.matchMedia("(pointer: coarse)").matches) {
      function quartzCardTilt() {
        document.querySelectorAll(".splash-card").forEach((c) => {
          if (c.__rrTilt) return
          c.__rrTilt = true
          c.addEventListener("mousemove", (e) => {
            if (window.innerWidth <= 800) return
            const r = c.getBoundingClientRect()
            const px = (e.clientX - r.left) / r.width - 0.5
            const py = (e.clientY - r.top) / r.height - 0.5
            c.style.transform = "perspective(800px) rotateX(" + (-py * 4) + "deg) rotateY(" + (px * 5) + "deg) translateY(-3px)"
          })
          c.addEventListener("mouseleave", () => { c.style.transform = "" })
        })
      }
      document.addEventListener("nav", quartzCardTilt)
      quartzCardTilt()
    }
  `)
  // --------------------------------------------------------------------------

  // --- Listing descriptions (custom): the remote folder/tag listing plugin
  // --- renders title + date + tags but no excerpt. Pull a short excerpt from
  // --- the content index and inject it into each row so folder/tag pages read
  // --- like the editorial index (title + description + date + tags).
  componentResources.afterDOMLoaded.push(`
    async function quartzListingDesc() {
      const rows = document.querySelectorAll(".page-listing .section-li")
      if (!rows.length) return
      try {
        const res = await fetch("/static/contentIndex.json")
        const idx = await res.json()
        rows.forEach((li) => {
          const desc = li.querySelector(".desc")
          const a = li.querySelector(".desc a")
          if (!desc || !a || desc.querySelector(".desc-text")) return
          let slug = ""
          try { slug = decodeURIComponent(new URL(a.href).pathname).replace(/^\\//, "").replace(/\\/$/, "") } catch (e) { return }
          const entry = idx[slug] || idx[slug + "/index"]
          if (!entry || !entry.content) return
          // contentIndex.json stores text HTML-escaped ("Ball&amp;Chain"); textContent
          // would show that literally, so decode entities first. A <textarea> decodes
          // without parsing tags or running anything.
          const dec = document.createElement("textarea")
          dec.innerHTML = entry.content
          const text = dec.value.replace(/\\s+/g, " ").trim()
          if (!text) return
          const max = 150
          const snip = text.length > max ? text.slice(0, max).replace(/\\s+\\S*$/, "") + "\\u2026" : text
          const p = document.createElement("p")
          p.className = "desc-text"
          p.textContent = snip
          desc.appendChild(p)
        })
      } catch (e) {
        console.error("[listing-desc]", e)
      }
    }
    document.addEventListener("nav", quartzListingDesc)
    quartzListingDesc()
  `)
  // --------------------------------------------------------------------------

  // --- Right-rail panels (custom) -------------------------------------------
  // INDEX/FOLDER/TAG pages: inject "Browse by tag" + "Recently tended" boxes.
  // NOTE pages: inject an outgoing "Links" box from the article's internal
  // links (the built-in backlinks plugin already supplies incoming links).
  componentResources.afterDOMLoaded.push(`
    function quartzMakeRail(title, bodyClass) {
      const rail = document.createElement("div")
      rail.className = "rr-rail"
      const h = document.createElement("h3")
      h.textContent = title
      const body = document.createElement("div")
      body.className = bodyClass
      rail.appendChild(h)
      rail.appendChild(body)
      return { rail: rail, body: body }
    }
    function quartzBuildRails() {
      const right = document.querySelector(".right.sidebar")
      if (!right) return
      // Idempotent: clear anything we injected on a previous page.
      right.querySelectorAll(".rr-rail").forEach((el) => el.remove())

      const listing = document.querySelector(".page-listing")
      if (listing) {
        // (No "Browse by tag" rail: it duplicates the in-page tag-filter pills.
        // Tags still appear on individual note pages.)
        // --- Recently tended (listing is date-sorted; take the first few
        // dated entries, skipping folders / undated rows) ---
        const rows = Array.from(listing.querySelectorAll(".section-li")).filter((li) => {
          const m = li.querySelector(".meta")
          return m && m.textContent.trim()
        }).slice(0, 5)
        if (rows.length) {
          const made = quartzMakeRail("Recently tended", "rr-recent")
          rows.forEach((li) => {
            const link = li.querySelector(".desc a, h3 a")
            if (!link) return
            const a = document.createElement("a")
            a.setAttribute("href", link.getAttribute("href"))
            const name = document.createElement("span")
            name.textContent = (link.textContent || "").trim()
            a.appendChild(name)
            const metaEl = li.querySelector(".meta")
            if (metaEl && metaEl.textContent.trim()) {
              const d = document.createElement("span")
              d.className = "rr-date"
              d.textContent = metaEl.textContent.trim()
              a.appendChild(d)
            }
            made.body.appendChild(a)
          })
          // Place recent after the tag cloud.
          right.insertBefore(made.rail, right.querySelector(".rr-rail")?.nextSibling || null)
        }
        return
      }

      // --- NOTE pages: outgoing links ---
      const article = document.querySelector(".center article")
      if (!article) return
      const seen = new Set()
      const links = []
      article.querySelectorAll("a.internal:not(.broken)").forEach((a) => {
        if (a.closest(".tags") || a.classList.contains("tag-link")) return
        let key = ""
        try { key = new URL(a.href).pathname } catch (e) { return }
        if (!key || seen.has(key)) return
        seen.add(key)
        const text = (a.textContent || "").trim()
        if (!text) return
        links.push({ href: a.getAttribute("href"), text: text })
      })
      if (links.length) {
        const made = quartzMakeRail("Links", "rr-links")
        links.slice(0, 12).forEach((l) => {
          const a = document.createElement("a")
          a.className = "internal"
          a.setAttribute("href", l.href)
          a.textContent = l.text
          made.body.appendChild(a)
        })
        right.appendChild(made.rail)
      }
    }
    document.addEventListener("nav", quartzBuildRails)
    quartzBuildRails()
  `)
  // --------------------------------------------------------------------------

  // --- "/" opens search (custom) --------------------------------------------
  // Pressing "/" anywhere focuses the search box, unless the user is already
  // typing in a field (input/textarea/select/contenteditable) or search is open.
  componentResources.afterDOMLoaded.push(`
    function quartzIsTypingTarget(el) {
      if (!el || !el.tagName) return false
      const tag = el.tagName
      return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable === true
    }
    document.addEventListener("keydown", (e) => {
      if (e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey) return
      if (quartzIsTypingTarget(e.target)) return
      if (document.querySelector(".search-container.active")) return
      const btn = document.querySelector(".search > .search-button")
      if (!btn) return
      e.preventDefault()
      btn.click()
    })
  `)
  // --------------------------------------------------------------------------

  // --- Live "scroll the open note to the search term" (custom) ---------------
  // While the search box is open and you're reading a note, typing a term jumps
  // the underlying article to (and highlights) the first occurrence of that
  // text, so dismissing search lands you right on it. Independent of the
  // result list, which still filters as usual.
  componentResources.afterDOMLoaded.push(`
    function quartzClearNoteHit() {
      document.querySelectorAll(".rr-search-hit").forEach((s) => {
        const p = s.parentNode
        if (!p) return
        p.replaceChild(document.createTextNode(s.textContent || ""), s)
        p.normalize()
      })
    }
    function quartzScrollNoteToTerm(term) {
      quartzClearNoteHit()
      if (!term || term.length < 2) return
      const article = document.querySelector(".center article")
      if (!article) return
      const lower = term.toLowerCase()
      const candidates = article.querySelectorAll("p, li, td, th, blockquote, h1, h2, h3, h4, h5, h6")
      for (const el of candidates) {
        const text = el.textContent || ""
        const idx = text.toLowerCase().indexOf(lower)
        if (idx === -1) continue
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
        let charCount = 0, startNode = null, startOffset = 0, endNode = null, endOffset = 0, node
        while ((node = walker.nextNode())) {
          const len = node.nodeValue ? node.nodeValue.length : 0
          if (!startNode && charCount + len > idx) { startNode = node; startOffset = idx - charCount }
          if (startNode && charCount + len >= idx + term.length) { endNode = node; endOffset = idx + term.length - charCount; break }
          charCount += len
        }
        if (!startNode || !endNode) continue
        try {
          const range = document.createRange()
          range.setStart(startNode, startOffset)
          range.setEnd(endNode, endOffset)
          const span = document.createElement("span")
          span.className = "rr-search-hit"
          range.surroundContents(span)
          span.scrollIntoView({ block: "center", behavior: "smooth" })
        } catch (e) {
          el.scrollIntoView({ block: "center", behavior: "smooth" })
        }
        return
      }
    }
    let quartzTermTimer = null
    document.addEventListener("input", (e) => {
      const t = e.target
      if (!t || !t.classList || !t.classList.contains("search-bar")) return
      const query = (t.value || "").split(/\\s+/).filter((w) => w && w[0] !== "#").join(" ").trim()
      if (quartzTermTimer) clearTimeout(quartzTermTimer)
      quartzTermTimer = setTimeout(() => quartzScrollNoteToTerm(query), 200)
    })
    document.addEventListener("nav", quartzClearNoteHit)
  `)
  // --------------------------------------------------------------------------

  // --- Home "recent notes" (custom) -----------------------------------------
  // The home Notes card shows the most recent dated notes. contentIndex has no
  // dates, so pull them from the rendered /notes/ listing (already date-sorted),
  // skipping folder rows (their href ends in "/").
  componentResources.afterDOMLoaded.push(`
    async function quartzHomeRecent() {
      const slot = document.querySelector(".home-splash .splash-recent")
      if (!slot) return
      try {
        const res = await fetch("/notes/")
        const html = new DOMParser().parseFromString(await res.text(), "text/html")
        const rows = Array.from(html.querySelectorAll(".page-listing .section-li")).filter((li) => {
          const a = li.querySelector(".desc a, h3 a")
          const m = li.querySelector(".meta")
          return a && a.getAttribute("href") && !a.getAttribute("href").endsWith("/") && m && m.textContent.trim()
        }).slice(0, 4)
        slot.replaceChildren()
        rows.forEach((li) => {
          const a = li.querySelector(".desc a, h3 a")
          const row = document.createElement("span")
          row.className = "rrow"
          const name = document.createElement("span")
          name.textContent = (a.textContent || "").trim()
          const date = document.createElement("span")
          date.className = "rrow-date"
          date.textContent = (li.querySelector(".meta").textContent || "").trim()
          row.appendChild(name)
          row.appendChild(date)
          slot.appendChild(row)
        })
      } catch (e) {
        console.error("[home-recent]", e)
      }
    }
    document.addEventListener("nav", quartzHomeRecent)
    quartzHomeRecent()
  `)

  // --- Home cards: count + featured item (custom) ----------------------------
  // One routine fills every home card that names a section (data-section="games"):
  //   - .splash-count  -> "5 games" (published pages under that folder, any depth,
  //     folder index pages excluded). "Coming soon" if the section is empty.
  //   - .splash-feature (only on cards with data-feature) -> the page marked
  //     \`featured: true\` in that section, else its newest page: picture, title,
  //     one-line summary. Clicking it opens that item (the rest of the card opens
  //     the section). A new section card needs only those attributes, no new code.
  componentResources.afterDOMLoaded.push(`
    async function quartzHomeCards() {
      const cards = document.querySelectorAll(".home-splash .splash-card[data-section]")
      if (!cards.length) return
      let idx
      try {
        idx = await (await fetch("/static/contentIndex.json")).json()
      } catch (e) {
        console.error("[home-cards]", e)
        return
      }
      const dec = document.createElement("textarea")
      const plain = (html) => { dec.innerHTML = html || ""; return dec.value.replace(/\\s+/g, " ").trim() }
      cards.forEach((card) => {
        const sec = card.dataset.section
        const items = Object.entries(idx)
          .filter(([slug]) => slug.startsWith(sec + "/") && slug !== sec + "/index" && !slug.endsWith("/index"))
          .map(([slug, e]) => Object.assign({ slug: slug }, e))
        const countEl = card.querySelector(".splash-count")
        if (countEl) {
          const n = items.length
          countEl.textContent = n === 0 ? "Coming soon" : n + " " + (n === 1 ? card.dataset.noun : card.dataset.nouns)
        }
        const slot = card.querySelector(".splash-feature")
        if (!slot || !card.hasAttribute("data-feature")) return
        slot.replaceChildren()
        if (!items.length) return
        const byNewest = (a, b) => (b.ts || 0) - (a.ts || 0)
        const pick = items.filter((e) => e.featured).sort(byNewest)[0] || items.slice().sort(byNewest)[0]
        const href = "/" + pick.slug
        slot.dataset.href = href
        slot.setAttribute("role", "link")
        slot.setAttribute("tabindex", "0")
        slot.setAttribute("aria-label", "Featured: " + plain(pick.title))
        if (pick.thumbnail) {
          const img = document.createElement("img")
          img.className = "sf-img"
          img.src = pick.thumbnail
          img.alt = ""
          img.loading = "lazy"
          // A picture that fails to load (e.g. a blocked video host) falls back to text only.
          img.onerror = () => { img.remove(); slot.style.gridTemplateColumns = "1fr" }
          slot.appendChild(img)
        } else {
          slot.style.gridTemplateColumns = "1fr"
        }
        const text = document.createElement("span")
        text.className = "sf-text"
        const label = document.createElement("span")
        label.className = "sf-label"
        label.textContent = pick.featured ? "Featured" : "Newest"
        const title = document.createElement("span")
        title.className = "sf-title"
        title.textContent = plain(pick.title)
        text.appendChild(label)
        text.appendChild(title)
        const summary = plain(pick.content)
        if (summary) {
          const d = document.createElement("span")
          d.className = "sf-desc"
          d.textContent = summary.length > 140 ? summary.slice(0, 140).replace(/\\s+\\S*$/, "") + "\\u2026" : summary
          text.appendChild(d)
        }
        slot.appendChild(text)
      })
    }
    // The featured item sits inside the card's own <a>, so it can't be a nested
    // link; open it here instead and stop the card's link from firing.
    function quartzOpenFeature(e) {
      const f = e.target.closest && e.target.closest(".home-splash .splash-feature[data-href]")
      if (!f) return
      if (e.type === "keydown" && e.key !== "Enter") return
      // Let ctrl/cmd/shift/middle-click fall through to the card (new tab etc.).
      if (e.type === "click" && (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || e.button !== 0)) return
      e.preventDefault()
      e.stopPropagation()
      const url = new URL(f.dataset.href, location.origin)
      if (window.spaNavigate) window.spaNavigate(url)
      else location.assign(url)
    }
    if (!window.__quartzHomeFeatureBound) {
      window.__quartzHomeFeatureBound = true
      document.addEventListener("click", quartzOpenFeature, true)
      document.addEventListener("keydown", quartzOpenFeature, true)
    }
    document.addEventListener("nav", quartzHomeCards)
    quartzHomeCards()
  `)
  // --------------------------------------------------------------------------

  // --- Home tag chips (custom) -----------------------------------------------
  // The "browse by tag" chips are hand-picked in content/index.md. Hide any chip
  // whose tag no published page uses, so a renamed or retired tag can never
  // send a visitor to an empty or missing tag page.
  componentResources.afterDOMLoaded.push(`
    async function quartzHomeTags() {
      const chips = document.querySelectorAll('.home-splash .splash-foot a[href^="/tags/"]')
      if (!chips.length) return
      try {
        const res = await fetch("/static/contentIndex.json")
        const idx = await res.json()
        const used = new Set()
        Object.entries(idx).forEach(([slug, e]) => {
          if (slug.startsWith("tags/")) return
          ;(e.tags || []).forEach((t) => used.add(String(t).toLowerCase()))
        })
        chips.forEach((a) => {
          const tag = decodeURIComponent(a.getAttribute("href").slice("/tags/".length)).toLowerCase()
          a.hidden = !used.has(tag)
        })
      } catch (e) {
        console.error("[home-tags]", e)
      }
    }
    document.addEventListener("nav", quartzHomeTags)
    quartzHomeTags()
  `)
  // --------------------------------------------------------------------------

  if (cfg.enableSPA) {
    componentResources.afterDOMLoaded.push(spaRouterScript)
  } else {
    componentResources.afterDOMLoaded.push(`
      window.spaNavigate = (url, _) => window.location.assign(url)
      window.addCleanup = () => {}
      const event = new CustomEvent("nav", { detail: { url: document.body.dataset.slug } })
      document.dispatchEvent(event)
    `)
  }
}

// This emitter should not update the `resources` parameter. If it does, partial
// rebuilds may not work as expected.
export const ComponentResources: QuartzEmitterPlugin = () => {
  return {
    name: "ComponentResources",
    async *emit(ctx, _content, resources) {
      const cfg = ctx.cfg.configuration
      // component specific scripts and styles
      const componentResources = getComponentResources(ctx)
      let googleFontsStyleSheet = ""
      if (cfg.theme.fontOrigin === "local") {
        // let the user do it themselves in css
      } else if (cfg.theme.fontOrigin === "googleFonts" && !cfg.theme.cdnCaching) {
        // when cdnCaching is true, we link to google fonts in Head.tsx
        const theme = ctx.cfg.configuration.theme
        const response = await fetch(googleFontHref(theme))
        googleFontsStyleSheet = await response.text()

        if (theme.typography.title) {
          const title = ctx.cfg.configuration.pageTitle
          const response = await fetch(googleFontSubsetHref(theme, title))
          googleFontsStyleSheet += `\n${await response.text()}`
        }

        if (!cfg.baseUrl) {
          throw new Error(
            "baseUrl must be defined when using Google Fonts without cfg.theme.cdnCaching",
          )
        }

        const { processedStylesheet, fontFiles } = await processGoogleFonts(
          googleFontsStyleSheet,
          cfg.baseUrl,
        )
        googleFontsStyleSheet = processedStylesheet

        // Download and save font files
        for (const fontFile of fontFiles) {
          const res = await fetch(fontFile.url)
          if (!res.ok) {
            throw new Error(`Failed to fetch font ${fontFile.filename}`)
          }

          const buf = await res.arrayBuffer()
          yield write({
            ctx,
            slug: joinSegments("static", "fonts", fontFile.filename) as FullSlug,
            ext: `.${fontFile.extension}`,
            content: Buffer.from(buf),
          })
        }
      }

      // important that this goes *after* component scripts
      // as the "nav" event gets triggered here and we should make sure
      // that everyone else had the chance to register a listener for it
      addGlobalPageResources(ctx, componentResources)

      const useHashing = !ctx.argv.serve

      // Separate global CSS (added by addGlobalPageResources, e.g. popover CSS)
      // from component CSS. Global CSS was pushed onto componentResources.css
      // AFTER getComponentResources() returned, so it's not in componentCssStrings.
      const globalCss = componentResources.css.filter(
        (c) => !componentResources.componentCssStrings.has(c),
      )

      // Core CSS: theme + fonts + global CSS + base styles (no per-component CSS)
      const quartzBase = joinStyles(
        ctx.cfg.configuration.theme,
        googleFontsStyleSheet,
        ...globalCss,
        baseStyles,
      )
      const stylesheet = `@layer quartz-base {\n${quartzBase}\n}\n${customStyles}`

      const prescript = await joinScripts(componentResources.beforeDOMLoaded)

      let postscript: string
      if (!useHashing) {
        // Serve mode: monolithic IIFE bundle for fast rebuilds
        postscript = await joinScripts(componentResources.afterDOMLoaded)
      } else {
        // Production: emit each afterDOMLoaded script as an individual cached file,
        // then generate an orchestrator that imports them with correct ordering.
        // The last script is always the SPA router (pushed last by addGlobalPageResources),
        // which must execute after all other scripts register their nav listeners.
        const scripts = componentResources.afterDOMLoaded
        const scriptFilenames: string[] = []

        for (let i = 0; i < scripts.length; i++) {
          const hash = hashContent(scripts[i])
          const slug = `static/scripts/script-${i}-${hash}`
          const filename = `${slug}.js`
          scriptFilenames.push(filename)

          yield write({
            ctx,
            slug: slug as FullSlug,
            ext: ".js",
            content: scripts[i],
          })
        }

        // Generate orchestrator: import all component scripts in parallel,
        // then import SPA router last (it dispatches the initial nav event)
        const componentImports = scriptFilenames
          .slice(0, -1)
          .map((f) => `import("./${f}")`)
          .join(",\n  ")

        const spaImport = `await import("./${scriptFilenames[scriptFilenames.length - 1]}");`

        postscript = [`await Promise.all([\n  ${componentImports}\n]);`, spaImport]
          .filter(Boolean)
          .join("\n")
      }

      const lightningTargets = {
        safari: (15 << 16) | (6 << 8), // 15.6
        ios_saf: (15 << 16) | (6 << 8), // 15.6
        edge: 115 << 16,
        firefox: 102 << 16,
        chrome: 109 << 16,
      }

      const cssContent = transform({
        filename: "index.css",
        code: Buffer.from(stylesheet),
        minify: true,
        targets: lightningTargets,
        include: Features.MediaQueries,
      }).code.toString()

      const cssStringToFilename = new Map<string, string>()
      for (const cssString of componentResources.componentCssStrings) {
        if (cssStringToFilename.has(cssString)) continue

        const wrapped = `@layer quartz-base {\n${cssString}\n}`
        const minified = transform({
          filename: "component.css",
          code: Buffer.from(wrapped),
          minify: true,
          targets: lightningTargets,
          include: Features.MediaQueries,
        }).code.toString()

        const hash = hashContent(minified)
        const slug = `component-${hash}`
        const filename = `${slug}.css`
        cssStringToFilename.set(cssString, filename)

        yield write({
          ctx,
          slug: slug as FullSlug,
          ext: ".css",
          content: minified,
        })
      }

      ctx.componentCssMap = cssStringToFilename

      // Extract inline CSS/JS from plugin externalResources() into external files.
      // This prevents large inline payloads (e.g. theme CSS) from being duplicated
      // into every HTML page's <head>.
      const extractedInlineResources = new Map<string, string>()
      for (const cssResource of resources.css) {
        if (!(cssResource.inline ?? false)) continue

        let output: string
        try {
          output = transform({
            filename: "plugin-resource.css",
            code: Buffer.from(cssResource.content),
            minify: true,
            targets: lightningTargets,
            include: Features.MediaQueries,
          }).code.toString()
        } catch {
          output = cssResource.content
        }

        const hash = hashContent(output)
        const slug = `static/resource-style-${hash}`
        const filename = `${slug}.css`
        extractedInlineResources.set(cssResource.content, filename)

        yield write({
          ctx,
          slug: slug as FullSlug,
          ext: ".css",
          content: output,
        })
      }

      for (const jsResource of resources.js) {
        if (jsResource.contentType !== "inline") continue

        const minified = await joinScripts([jsResource.script])
        const hash = hashContent(minified)
        const loadTimePrefix = jsResource.loadTime === "beforeDOMReady" ? "before" : "after"
        const slug = `static/resource-${loadTimePrefix}-${hash}`
        const filename = `${slug}.js`
        extractedInlineResources.set(jsResource.script, filename)

        yield write({
          ctx,
          slug: slug as FullSlug,
          ext: ".js",
          content: minified,
        })
      }

      ctx.extractedInlineResources = extractedInlineResources

      const cssHash = useHashing ? hashContent(cssContent) : null
      const prescriptHash = useHashing ? hashContent(prescript) : null
      const postscriptHash = useHashing ? hashContent(postscript) : null

      const cssSlug = cssHash ? `index-${cssHash}` : "index"
      const prescriptSlug = prescriptHash ? `prescript-${prescriptHash}` : "prescript"
      const postscriptSlug = postscriptHash ? `postscript-${postscriptHash}` : "postscript"

      ctx.hashedResourceNames = {
        "index.css": `${cssSlug}.css`,
        "prescript.js": `${prescriptSlug}.js`,
        "postscript.js": `${postscriptSlug}.js`,
      }

      yield write({
        ctx,
        slug: cssSlug as FullSlug,
        ext: ".css",
        content: cssContent,
      })

      yield write({
        ctx,
        slug: prescriptSlug as FullSlug,
        ext: ".js",
        content: prescript,
      })

      yield write({
        ctx,
        slug: postscriptSlug as FullSlug,
        ext: ".js",
        content: postscript,
      })
    },
    async *partialEmit() {},
  }
}
