/*
 * Scroll animation for the download page, ported from the sticky-stack effect on
 * the portfolio "Projects" page (Lenis smooth scroll + framer-motion useScroll /
 * useTransform).
 *
 *   1. Lenis gives the whole page inertial smooth scrolling.
 *   2. Page sections stack: hero, colors and popup each pin while the next section
 *      slides over them. The section underneath scales down a little and is
 *      cropped, with a soft edge, at the line where the next section begins.
 *   3. Cards stack by visual row. In "Everything you need to stay informed" the
 *      grid shows 3 cards per row on desktop, 2 on tablet / foldable and 1 on a
 *      phone; each row pins and the next row slides over it. "Install in a
 *      minute" uses the same stack for its three steps.
 *
 * Nothing is restyled. Sections have no background of their own, so the covered
 * section is cropped instead of getting one. At rest the page is identical to
 * before. `scale` is the independent CSS property, so it stacks with the cards'
 * existing `transform` hover and entrance animations.
 *
 * Sections that contain a card stack are not pinned themselves (a pinned section
 * holds still, which would freeze the cards inside it).
 *
 * Skipped for prefers-reduced-motion; stacking is skipped when the browser lacks
 * sticky positioning or the `scale` property.
 */
(function () {
  'use strict';

  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  var clamp = function (v, a, b) { return v < a ? a : v > b ? b : v; };
  var root = document.documentElement;

  /* ---------- Lenis smooth scroll (same feel as <ReactLenis root>) ---------- */
  if (window.Lenis) {
    var lcss = document.createElement('style');
    // lenis.css, plus: the page sets html{scroll-behavior:smooth}, which fights Lenis.
    lcss.textContent =
      'html.lenis,html.lenis body{height:auto}' +
      '.lenis.lenis-smooth{scroll-behavior:auto !important}' +
      '.lenis.lenis-smooth [data-lenis-prevent]{overscroll-behavior:contain}' +
      '.lenis.lenis-stopped{overflow:clip}';
    document.head.appendChild(lcss);
    try { new window.Lenis({ autoRaf: true, lerp: 0.1 }); } catch (e) {}
  }

  if (!(window.CSS && CSS.supports && CSS.supports('position', 'sticky') && CSS.supports('scale', '1'))) return;

  /* ---------- what to animate ---------- */
  var secs = Array.prototype.slice.call(document.querySelectorAll('header.hero, section.block'));
  var footer = document.querySelector('footer');
  var gridEl = document.querySelector('section .grid');   // feature cards
  var dlEl = document.getElementById('dlList');            // download cards
  var stepsEl = document.getElementById('steps');          // install steps
  function toArr(l) { return Array.prototype.slice.call(l); }

  // card stacks: { box, zone, after, head, items, base, off, gap, per, rows:[{top,h,els}] }
  //   zone  = what holds the heading and the cards (it is cropped where `after` begins)
  //   after = what slides over the finished stack (the next section, or the terminal box)
  var heads = toArr(document.querySelectorAll('.head.pin'));   // headings that stay pinned above a stack
  function secOf(box) { return box.closest('section'); }
  function headOf(box) { var sec = secOf(box); return sec && sec.querySelector('.head.pin'); }
  var stacks = [];
  function addStack(box, zone, after) {
    if (!box || !zone || !after) return;
    var items = toArr(box.querySelectorAll(':scope > .card, :scope > .terminal')).filter(function (el) { return el.getClientRects().length; });   // skip hidden ones (the address box on Safari)
    if (items.length) stacks.push({ box: box, zone: zone, after: after, head: headOf(box), items: items });
  }
  if (gridEl) addStack(gridEl, gridEl.closest('.wrap'), secOf(gridEl).nextElementSibling);
  if (dlEl) addStack(dlEl, dlEl.closest('.pinzone'), secOf(dlEl).nextElementSibling);
  if (stepsEl) addStack(stepsEl, stepsEl.closest('.pinzone'), (function () {
    var box = document.getElementById('addrBox');                      // the address box slides over the steps
    return box && box.getClientRects().length ? box : document.getElementById('installNotes');   // (Safari hides it)
  })());

  var style = document.createElement('style');
  style.textContent =
    // sections: pinned ones are sticky; the rest only need to be positioned so they
    // paint above the pinned ones, in document order
    'html.stackx .sec-pin{position:sticky}' +
    'html.stackx .sec-top{position:relative}' +
    // feature grid: flex-wrap gives the same columns as auto-fit/minmax(300px,1fr)
    // (3 / 2 / 1 per row) and, unlike grid, lets cards stay sticky across rows
    '.grid.stack,.istack.stack{display:flex;flex-wrap:wrap;align-content:flex-start}' +
    '.grid.stack>.card{flex:1 0 min(300px,100%)}' +
    // install: download cards and steps share one stack (its flex layout is in the page CSS)
    '.grid.stack>.card,.istack.stack>.card,.istack.stack>.terminal{position:sticky;transform-origin:50% 0}';
  document.head.appendChild(style);

  var SEC_SHRINK = 0.05, FEATHER = 56;
  var vh = innerHeight, raf = 0;
  var sT = [], sH = [], sPin = [], pinned = [];

  // a section that holds a card stack stays unpinned; the last one only covers
  secs.forEach(function (el, i) {
    pinned[i] = i < secs.length - 1 && !el.querySelector('.grid, .istack');
    el.classList.add(pinned[i] ? 'sec-pin' : 'sec-top');
  });
  if (footer) footer.classList.add('sec-top');

  function measure() {
    vh = innerHeight;
    var y = scrollY, small = innerWidth < 640;

    // switch every effect off, read the natural layout, switch it back on (same task: no paint)
    root.classList.remove('stackx');
    // clear our own `top` too: the cards are position:relative in the page's CSS, so a
    // leftover top would shift them and skew the measurement
    stacks.forEach(function (g) { g.box.classList.remove('stack'); g.box.style.minHeight = ''; g.after.style.marginTop = ''; if (footer) footer.style.minHeight = ''; g.items.forEach(function (el) { el.style.scale = ''; el.style.top = ''; el.style.marginTop = ''; el.style.marginBottom = ''; }); });
    if (stepsEl) { stepsEl.style.marginTop = ''; var h0 = headOf(stepsEl); if (h0) h0.style.marginBottom = ''; }
    secs.forEach(function (el) { el.style.scale = ''; el.style.top = ''; });

    stacks.forEach(function (g) {
      g.base = small ? 72 : 96; g.off = small ? 12 : 18;
      if (g.head) g.base = Math.ceil(g.head.offsetHeight) + (small ? 10 : 14);   // start below the pinned heading
      // desktop: the download cards stop in the middle of the screen, never higher than the heading allows
      if (g.box === dlEl && innerWidth >= 1024) g.base = Math.max(g.base, Math.round((vh - g.box.offsetHeight) / 2));
      g.gap = parseFloat(getComputedStyle(g.box).rowGap) || 16;
      g.rows = [];
      g.items.forEach(function (el) {
        var top = el.getBoundingClientRect().top + y, row = g.rows[g.rows.length - 1];
        if (row && Math.abs(top - row.top) < 2) row.els.push(el);        // same visual row
        else g.rows.push({ top: top, h: 0, els: [el] });
        g.rows[g.rows.length - 1].h = Math.max(g.rows[g.rows.length - 1].h, el.offsetHeight);
      });
      if (g.line) {                                                       // steps: keep the grid track width
        var bw = g.box.getBoundingClientRect().width, mw = 0;
        g.items.forEach(function (el) { mw = Math.max(mw, el.getBoundingClientRect().width); });
        g.box.style.setProperty('--sw', (mw > bw + 0.5 ? mw : 0) + 'px');
      }
      // shrink per layer: 5%, eased down when a phone stacks many single-card rows
      // a sticky card cannot go below the bottom of its container. If an early card is taller than the
      // last one, it would be pushed up before the last card has landed, so give the container enough
      // extra height (min-height; rows stay packed at the top) to keep every card pinned until then
      var last = g.rows.length - 1, need = 0;
      g.rows.forEach(function (row, r) { need = Math.max(need, r * g.off + row.h); });
      g.extra = Math.max(0, need - (last * g.off + g.rows[last].h));
      // The stack stays fixed until whatever follows has slid over it:
      //  - `after` is pulled up by T so it overlaps the stack's pinned area,
      //  - the container is X taller, which is the scroll distance `after` needs to travel
      //    from the bottom of the screen to the top, while the cards stay pinned.
      var B = 0;
      g.rows.forEach(function (row, r) { B = Math.max(B, g.base + r * g.off + row.h); });
      // Install steps: the address box, the two lines and the footer follow directly in the normal flow
      // (no stacking, no overlap, no extra scroll space). The steps stay fixed only until the last step
      // has landed; the rest of the page then comes straight up behind it with no gap.
      var p = Math.max(0, g.after.getBoundingClientRect().top - g.box.getBoundingClientRect().bottom);
      var dwell = vh, cover = Math.round(Math.min(B + p, g.after.offsetHeight));
      if (g.box === stepsEl) { dwell = 0; cover = 0; }
      g.cover = cover;
      g.natural = g.box.offsetHeight;
      g.box.style.alignContent = 'start';
      g.box.style.minHeight = (g.natural + g.extra + dwell) + 'px';
      g.after.style.marginTop = (-g.cover) + 'px';
      g.per = g.rows.length > 1 ? Math.min(0.05, 0.15 / (g.rows.length - 1)) : 0;
    });

    // Install steps: a sticky box is pushed up once its bottom margin edge meets the bottom of its
    // container. Left alone, every card would stop with the same bottom edge, so card 3 would slide up
    // over cards 1 and 2 (and over the heading). Give the cards and the heading bottom margins that all
    // end on the same line, so they leave the screen together and keep their offsets. Matching negative
    // top margins keep the layout where it was.
    stacks.forEach(function (g) {
      if (g.box !== stepsEl) return;
      var end = 0, prev = 0;
      g.rows.forEach(function (row, r) { end = Math.max(end, g.base + r * g.off + row.h); });
      g.rows.forEach(function (row, r) {
        var mb = end - (g.base + r * g.off + row.h);
        row.els.forEach(function (el) { el.style.marginTop = (-prev) + 'px'; el.style.marginBottom = mb + 'px'; });
        prev = mb;
      });
      if (g.head) {
        var was = parseFloat(getComputedStyle(g.head).marginBottom) || 0;
        var hm = Math.max(was, end - g.head.offsetHeight);
        g.head.style.marginBottom = hm + 'px';
        g.box.style.marginTop = (was - hm) + 'px';
      }
    });

    // heights and margins above changed where the rows sit: read the row tops again
    var y2 = scrollY;
    stacks.forEach(function (g) { g.rows.forEach(function (row) { row.top = row.els[0].getBoundingClientRect().top + y2; }); });

    sT = []; sH = []; sPin = [];
    secs.forEach(function (el) {
      var r = el.getBoundingClientRect();
      sT.push(r.top + y); sH.push(r.height);
      sPin.push(Math.min(0, vh - r.height));   // tall sections pin when their bottom meets the viewport bottom
    });

    root.classList.add('stackx');
    stacks.forEach(function (g) { g.box.classList.add('stack'); });
    secs.forEach(function (el, i) {
      if (!pinned[i]) return;
      el.style.top = sPin[i] + 'px';
      el.style.transformOrigin = '50% ' + (-sPin[i]) + 'px';   // top edge of what is on screen
    });
    stacks.forEach(function (g) {
      g.rows.forEach(function (row, r) { row.els.forEach(function (el) { el.style.top = (g.base + r * g.off) + 'px'; }); });
    });
    update();
  }

  function updateSections(s) {
    var n = secs.length, top = [], i;
    for (i = 0; i < n; i++) {
      var nat = sT[i] - s;
      top[i] = pinned[i] ? Math.max(nat, sPin[i]) : nat;   // where each section sits on screen
    }
    for (i = 0; i < n - 1; i++) {
      if (!pinned[i]) continue;
      var el = secs[i], h = sH[i];
      var overlap = top[i] + h - top[i + 1];               // how far the next section reaches into this one
      if (overlap <= 0) {
        el.style.scale = ''; el.style.visibility = '';
        el.style.webkitMaskImage = el.style.maskImage = '';
        continue;
      }
      var sc = 1 - clamp(overlap / h, 0, 1) * SEC_SHRINK;
      el.style.scale = sc.toFixed(4);
      var oy = -sPin[i];
      var cut = oy + (top[i + 1] - top[i] - oy) / sc;      // crop line in the section's own coordinates
      if (cut <= 0) {                                       // fully covered: hide (also out of tab order)
        el.style.visibility = 'hidden';
        el.style.webkitMaskImage = el.style.maskImage = '';
      } else {
        el.style.visibility = '';
        if (cut >= h) el.style.webkitMaskImage = el.style.maskImage = '';
        else el.style.webkitMaskImage = el.style.maskImage =
          'linear-gradient(to bottom,#000 ' + (cut - FEATHER).toFixed(1) + 'px,transparent ' + cut.toFixed(1) + 'px)';
      }
    }
  }

  function updateStack(g, s) {
    var rows = g.rows, n = rows.length, arrive = [0], i, j;
    if (n < 2) return;
    for (j = 1; j < n; j++) {
      var pin = g.base + j * g.off;
      var from = g.base + (j - 1) * g.off + rows[j - 1].h + g.gap;   // where the row starts to overlap
      arrive[j] = clamp((from - (rows[j].top - s)) / Math.max(from - pin, 1), 0, 1);
    }
    for (i = 0; i < n; i++) {
      var shrink = 0;
      for (j = i + 1; j < n; j++) shrink += arrive[j] * g.per;
      var sc = shrink > 0 ? (1 - shrink).toFixed(4) : '', over = i > 0 && arrive[i] > 0.01;
      rows[i].els.forEach(function (el) { el.style.scale = sc; el.classList.toggle('is-over', over); });
    }
    if (g.line) g.box.style.setProperty('--line', (1 - clamp(arrive[1] * 2, 0, 1)).toFixed(3));
  }

  // crop a finished stack (heading and cards) where the next block starts, with a soft edge,
  // so what slides over it covers it cleanly (same idea as the section crop above)
  function updateCover(g) {
    var z = g.zone, zr = z.getBoundingClientRect();
    var cut = g.after.getBoundingClientRect().top - zr.top;
    if (cut >= zr.height) {
      z.style.visibility = ''; z.style.webkitMaskImage = z.style.maskImage = '';
    } else if (cut <= 0) {
      z.style.visibility = 'hidden'; z.style.webkitMaskImage = z.style.maskImage = '';
    } else {
      z.style.visibility = '';
      z.style.webkitMaskImage = z.style.maskImage =
        'linear-gradient(to bottom,#000 ' + (cut - 40).toFixed(1) + 'px,transparent ' + cut.toFixed(1) + 'px)';   // fully faded at the edge, so nothing shows inside the block that covers it
    }
  }

  function update() {
    raf = 0;
    var s = scrollY;
        updateSections(s);
    stacks.forEach(function (g) { updateStack(g, s); updateCover(g); });
  }
  function request() { if (!raf) raf = requestAnimationFrame(update); }

  addEventListener('scroll', request, { passive: true });
  // phones: showing / hiding the address bar fires `resize` mid-scroll. Re-measuring the whole page then
  // makes scrolling stutter, so on touch screens ignore small height-only changes
  var lastW = innerWidth, touch = matchMedia('(pointer: coarse)').matches;
  addEventListener('resize', function () {
    if (touch && innerWidth === lastW && Math.abs(innerHeight - vh) < 160) return;
    lastW = innerWidth;
    measure();
  });
  addEventListener('load', measure);
  if ('ResizeObserver' in window) {
    var ro = new ResizeObserver(measure);
    secs.forEach(function (el) { ro.observe(el); });
    stacks.forEach(function (g) { g.items.forEach(function (el) { ro.observe(el); }); });
    heads.forEach(function (h) { ro.observe(h); });
  }
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(measure);
  measure();
})();