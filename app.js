(() => {
  'use strict';

  /* ========================================================================
     1. Scroll-Driven Portrait Frame Sequence (Critically Damped Spring)
     ======================================================================== */
  const isCoarsePointer = window.matchMedia('(pointer: coarse)').matches;
  const FRAME_COUNT = 100;
  const FRAME_DIR = 'frames';
  const CONCURRENCY = isCoarsePointer ? 4 : 6;
  const SPRING_OMEGA = isCoarsePointer ? 12 : 10.5;
  const SNAP_EPSILON = 0.002;
  const VELOCITY_EPSILON = 0.01;
  const BLEND_MIN_VELOCITY = 0.6;
  const BLEND_FULL_VELOCITY = 3.6;
  const MAX_DPR = isCoarsePointer ? 1.5 : 2;

  const stage = document.getElementById('hero');
  const viewport = document.getElementById('canvas-viewport');
  const canvas = document.getElementById('sequence-canvas');

  const heroTitleGroup = document.getElementById('hero-title-group');
  const heroEyebrow = document.getElementById('hero-eyebrow');
  const heroNameLeft = document.getElementById('hero-name-left');
  const heroNameRight = document.getElementById('hero-name-right');
  const heroBottom = document.getElementById('hero-bottom');
  const heroFadeOverlay = document.getElementById('hero-fade-overlay');

  const reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  let reduceMotion = reducedMotionQuery.matches;

  function clamp(value, min, max) {
    return value < min ? min : value > max ? max : value;
  }

  function smoothstep(edge0, edge1, x) {
    const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
    return t * t * (3 - 2 * t);
  }

  if (stage && viewport && canvas) {
    const ctx = canvas.getContext('2d', { alpha: false });
    if (ctx) {
      const framePaths = Array.from(
        { length: FRAME_COUNT },
        (_, i) => `${FRAME_DIR}/frame_${String(i).padStart(4, '0')}.jpg`
      );

      /** @type {(HTMLImageElement | null)[]} */
      const loadedFrames = new Array(FRAME_COUNT).fill(null);
      const queuedOrLoading = new Uint8Array(FRAME_COUNT);
      const failedFrames = new Uint8Array(FRAME_COUNT);

      /** @type {number[]} */
      const loadQueue = [];
      let activeLoads = 0;

      let viewportWidth = 0;
      let viewportHeight = 0;
      let currentDpr = 1;

      let targetFrame = 0;
      let currentFrame = 0;
      let velocity = 0;
      let lastDrawnPrimary = -1;
      let lastDrawnSecondary = -1;
      let lastDrawnAlpha = -1;
      let lastDrawWidth = 0;
      let lastDrawHeight = 0;
      let lastDrawProgress = -1;
      let lastHeroProgress = -1;

      let rafId = 0;
      let lastTimestamp = 0;

      function getScrollProgress() {
        const rect = stage.getBoundingClientRect();
        const scrollable = Math.max(1, stage.offsetHeight - viewport.clientHeight);
        return clamp(-rect.top / scrollable, 0, 1);
      }

      function resizeCanvas() {
        const rect = viewport.getBoundingClientRect();
        const w = Math.max(1, Math.round(rect.width));
        const h = Math.max(1, Math.round(rect.height));
        const dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);

        // Ignore small mobile browser URL-bar height shifts to avoid mid-scroll canvas flashes.
        const isMinorMobileBarShift =
          isCoarsePointer &&
          viewportWidth > 0 &&
          w === viewportWidth &&
          dpr === currentDpr &&
          Math.abs(h - viewportHeight) < 110;
        if (isMinorMobileBarShift) {
          return false;
        }

        if (w === viewportWidth && h === viewportHeight && dpr === currentDpr) {
          return false;
        }

        viewportWidth = w;
        viewportHeight = h;
        currentDpr = dpr;

        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';

        lastDrawWidth = 0;
        lastDrawHeight = 0;
        return true;
      }

      function findNearestLoaded(index) {
        if (loadedFrames[index]) return index;
        for (let delta = 1; delta < FRAME_COUNT; delta++) {
          const before = index - delta;
          if (before >= 0 && loadedFrames[before]) return before;
          const after = index + delta;
          if (after < FRAME_COUNT && loadedFrames[after]) return after;
        }
        return -1;
      }

      function computeDrawRect(img, progress) {
        const iw = img.naturalWidth;
        const ih = img.naturalHeight;
        const scale = Math.max(viewportWidth / iw, viewportHeight / ih);
        const drawW = iw * scale;
        const drawH = ih * scale;

        const isPortrait = viewportHeight > viewportWidth;
        // Center slightly closer to the face on portrait phones/tablets so eyes stay well-framed.
        const anchorX = isPortrait ? 0.46 - 0.1 * progress : 0.48 - 0.12 * progress;
        const anchorY = 0.14;

        return {
          x: (viewportWidth - drawW) * anchorX,
          y: (viewportHeight - drawH) * anchorY,
          w: drawW,
          h: drawH,
        };
      }

      function updateHeroParallax(progress) {
        if (Math.abs(progress - lastHeroProgress) < 0.0004) return;
        lastHeroProgress = progress;

        if (reduceMotion) {
          if (heroNameLeft) heroNameLeft.style.transform = '';
          if (heroNameRight) heroNameRight.style.transform = '';
          if (heroTitleGroup) {
            heroTitleGroup.style.opacity = progress < 0.55 ? '1' : '0';
          }
          if (heroEyebrow) heroEyebrow.style.transform = '';
          if (heroBottom) {
            heroBottom.style.transform = '';
            heroBottom.style.opacity = progress < 0.45 ? '1' : '0';
            heroBottom.style.pointerEvents = progress < 0.45 ? 'auto' : 'none';
          }
          if (heroFadeOverlay) {
            heroFadeOverlay.style.opacity = String(smoothstep(0.65, 1, progress) * 0.72);
          }
          return;
        }

        const isStackedHero =
          viewportWidth <= 820 || (viewportWidth <= 1024 && viewportHeight > viewportWidth);
        const titleFade = 1 - smoothstep(0.08, 0.54, progress);
        const titleDrift = smoothstep(0, 0.6, progress);
        const bottomFade = 1 - smoothstep(0.05, 0.42, progress);
        const bottomDrift = smoothstep(0, 0.5, progress);
        const overlayFade = smoothstep(0.58, 1, progress) * 0.76;

        if (heroTitleGroup) {
          heroTitleGroup.style.opacity = titleFade.toFixed(3);
        }
        if (heroEyebrow) {
          heroEyebrow.style.transform = `translate3d(0, ${(-titleDrift * 22).toFixed(1)}px, 0)`;
        }
        if (heroNameLeft) {
          const shiftX = isStackedHero ? -titleDrift * 16 : -titleDrift * Math.min(130, viewportWidth * 0.085);
          heroNameLeft.style.transform = `translate3d(${shiftX.toFixed(1)}px, ${(-titleDrift * 14).toFixed(1)}px, 0)`;
        }
        if (heroNameRight) {
          const shiftX = isStackedHero ? titleDrift * 16 : titleDrift * Math.min(130, viewportWidth * 0.085);
          heroNameRight.style.transform = `translate3d(${shiftX.toFixed(1)}px, ${(-titleDrift * 14).toFixed(1)}px, 0)`;
        }
        if (heroBottom) {
          heroBottom.style.opacity = bottomFade.toFixed(3);
          heroBottom.style.transform = `translate3d(0, ${(bottomDrift * 28).toFixed(1)}px, 0)`;
          heroBottom.style.pointerEvents = bottomFade > 0.25 ? 'auto' : 'none';
        }
        if (heroFadeOverlay) {
          heroFadeOverlay.style.opacity = overlayFade.toFixed(3);
        }
      }

      function drawFrame(framePos, motionVelocity) {
        if (viewportWidth <= 0 || viewportHeight <= 0) return false;

        const clampedPos = clamp(framePos, 0, FRAME_COUNT - 1);
        const desiredIndex = clamp(Math.round(clampedPos), 0, FRAME_COUNT - 1);
        const primaryIndex = findNearestLoaded(desiredIndex);
        if (primaryIndex === -1) return false;

        const primaryImg = loadedFrames[primaryIndex];
        if (!primaryImg || primaryImg.naturalWidth === 0 || primaryImg.naturalHeight === 0) return false;

        let secondaryIndex = -1;
        let blendAlpha = 0;

        if (primaryIndex === desiredIndex) {
          const floorIdx = Math.floor(clampedPos);
          const ceilIdx = Math.min(FRAME_COUNT - 1, floorIdx + 1);
          const neighborIdx = primaryIndex === floorIdx ? ceilIdx : floorIdx;
          const dist = Math.abs(clampedPos - primaryIndex);
          const motionMix = clamp(
            (Math.abs(motionVelocity) - BLEND_MIN_VELOCITY) / (BLEND_FULL_VELOCITY - BLEND_MIN_VELOCITY),
            0,
            1
          );
          const candidateAlpha = dist * motionMix;

          if (neighborIdx !== primaryIndex && candidateAlpha > 0.02 && loadedFrames[neighborIdx]) {
            secondaryIndex = neighborIdx;
            blendAlpha = Math.min(0.5, candidateAlpha);
          }
        }

        const progress = clampedPos / (FRAME_COUNT - 1);
        const sizeChanged = viewportWidth !== lastDrawWidth || viewportHeight !== lastDrawHeight;
        const isCoverCropped =
          Math.abs(viewportWidth / viewportHeight - primaryImg.naturalWidth / primaryImg.naturalHeight) > 0.002;
        const anchorChanged = isCoverCropped && Math.abs(progress - lastDrawProgress) > 0.0005;
        const blendChanged =
          secondaryIndex !== lastDrawnSecondary || Math.abs(blendAlpha - lastDrawnAlpha) > 0.01;

        if (!sizeChanged && !anchorChanged && !blendChanged && primaryIndex === lastDrawnPrimary) {
          return primaryIndex === desiredIndex;
        }

        const rect = computeDrawRect(primaryImg, progress);
        ctx.globalAlpha = 1;
        ctx.drawImage(primaryImg, rect.x, rect.y, rect.w, rect.h);

        if (secondaryIndex !== -1 && blendAlpha > 0.02) {
          const secondaryImg = loadedFrames[secondaryIndex];
          if (secondaryImg && secondaryImg.naturalWidth > 0 && secondaryImg.naturalHeight > 0) {
            const secondaryRect = computeDrawRect(secondaryImg, progress);
            ctx.globalAlpha = blendAlpha;
            ctx.drawImage(secondaryImg, secondaryRect.x, secondaryRect.y, secondaryRect.w, secondaryRect.h);
            ctx.globalAlpha = 1;
          } else {
            secondaryIndex = -1;
            blendAlpha = 0;
          }
        }

        lastDrawnPrimary = primaryIndex;
        lastDrawnSecondary = secondaryIndex;
        lastDrawnAlpha = blendAlpha;
        lastDrawWidth = viewportWidth;
        lastDrawHeight = viewportHeight;
        lastDrawProgress = progress;

        return primaryIndex === desiredIndex;
      }

      function renderStep(timestamp) {
        rafId = 0;

        if (lastTimestamp === 0) lastTimestamp = timestamp;
        const dt = clamp((timestamp - lastTimestamp) / 1000, 0, 0.05);
        lastTimestamp = timestamp;

        if (reduceMotion) {
          currentFrame = targetFrame;
          velocity = 0;
        } else if (dt > 0) {
          const x = currentFrame - targetFrame;
          const exp = Math.exp(-SPRING_OMEGA * dt);
          const temp = (velocity + SPRING_OMEGA * x) * dt;
          velocity = (velocity - SPRING_OMEGA * temp) * exp;
          currentFrame = targetFrame + (x + temp) * exp;

          if (Math.abs(targetFrame - currentFrame) < SNAP_EPSILON && Math.abs(velocity) < VELOCITY_EPSILON) {
            currentFrame = targetFrame;
            velocity = 0;
          }
        }

        const progress = currentFrame / (FRAME_COUNT - 1);
        drawFrame(currentFrame, velocity);
        updateHeroParallax(progress);

        const stillMoving =
          Math.abs(targetFrame - currentFrame) >= SNAP_EPSILON || Math.abs(velocity) >= VELOCITY_EPSILON;
        if (stillMoving) {
          rafId = requestAnimationFrame(renderStep);
        } else {
          lastTimestamp = 0;
        }
      }

      function scheduleRender() {
        if (!rafId) {
          lastTimestamp = 0;
          rafId = requestAnimationFrame(renderStep);
        }
      }

      function onFrameReady(index, img) {
        loadedFrames[index] = img;
        const desiredIndex = clamp(Math.round(currentFrame), 0, FRAME_COUNT - 1);
        if (
          lastDrawnPrimary === -1 ||
          Math.abs(index - desiredIndex) < Math.abs(lastDrawnPrimary - desiredIndex) ||
          (Math.abs(index - desiredIndex) === 1 && lastDrawnSecondary === -1 && Math.abs(velocity) > BLEND_MIN_VELOCITY)
        ) {
          drawFrame(currentFrame, velocity);
        }
      }

      function buildInitialQueue() {
        const seen = new Uint8Array(FRAME_COUNT);
        for (const idx of [0, FRAME_COUNT - 1]) {
          if (!seen[idx]) {
            seen[idx] = 1;
            loadQueue.push(idx);
          }
        }
        for (const stride of [16, 8, 4, 2, 1]) {
          for (let i = 0; i < FRAME_COUNT; i += stride) {
            if (!seen[i]) {
              seen[i] = 1;
              loadQueue.push(i);
            }
          }
        }
      }

      function prioritizeAround(centerIndex) {
        const priority = [];
        for (let d = 0; d <= 8; d++) {
          const candidates = d === 0 ? [centerIndex] : [centerIndex + d, centerIndex - d];
          for (const idx of candidates) {
            if (idx >= 0 && idx < FRAME_COUNT && !loadedFrames[idx] && !failedFrames[idx]) {
              const pos = loadQueue.indexOf(idx);
              if (pos >= 0) {
                loadQueue.splice(pos, 1);
                priority.push(idx);
              }
            }
          }
        }
        if (priority.length > 0) {
          loadQueue.unshift(...priority);
        }
      }

      function pumpQueue() {
        while (activeLoads < CONCURRENCY && loadQueue.length > 0) {
          const index = loadQueue.shift();
          if (index === undefined || queuedOrLoading[index] || loadedFrames[index]) continue;

          queuedOrLoading[index] = 1;
          activeLoads++;

          const img = new Image();
          img.decoding = 'async';
          if (index === 0) img.fetchPriority = 'high';

          const finish = () => {
            activeLoads--;
            pumpQueue();
          };

          const markDecoded = () => {
            if (img.naturalWidth > 0) {
              onFrameReady(index, img);
            } else {
              failedFrames[index] = 1;
            }
            finish();
          };

          img.onload = () => {
            if (typeof img.decode === 'function') {
              img.decode().then(markDecoded, markDecoded);
            } else {
              markDecoded();
            }
          };

          img.onerror = () => {
            failedFrames[index] = 1;
            finish();
          };

          img.src = framePaths[index];
        }
      }

      function onHeroScroll() {
        const progress = getScrollProgress();
        targetFrame = progress * (FRAME_COUNT - 1);
        prioritizeAround(Math.round(targetFrame));
        pumpQueue();
        scheduleRender();
      }

      function onResize() {
        if (resizeCanvas()) {
          const progress = getScrollProgress();
          targetFrame = progress * (FRAME_COUNT - 1);
          if (Math.abs(targetFrame - currentFrame) < SNAP_EPSILON || reduceMotion) {
            currentFrame = targetFrame;
            velocity = 0;
          }
          lastHeroProgress = -1;
          drawFrame(currentFrame, velocity);
          updateHeroParallax(currentFrame / (FRAME_COUNT - 1));
          scheduleRender();
        }
      }

      function onReducedMotionChange(event) {
        reduceMotion = event.matches;
        lastHeroProgress = -1;
        if (reduceMotion) {
          currentFrame = targetFrame;
          velocity = 0;
        }
        updateHeroParallax(currentFrame / (FRAME_COUNT - 1));
        scheduleRender();
      }

      if (typeof reducedMotionQuery.addEventListener === 'function') {
        reducedMotionQuery.addEventListener('change', onReducedMotionChange);
      } else if (typeof reducedMotionQuery.addListener === 'function') {
        reducedMotionQuery.addListener(onReducedMotionChange);
      }

      resizeCanvas();
      const initialProgress = getScrollProgress();
      targetFrame = initialProgress * (FRAME_COUNT - 1);
      currentFrame = targetFrame;
      updateHeroParallax(initialProgress);

      buildInitialQueue();
      prioritizeAround(Math.round(currentFrame));
      pumpQueue();

      window.addEventListener('scroll', onHeroScroll, { passive: true });
      window.addEventListener('resize', onResize, { passive: true });
      if (typeof ResizeObserver === 'function') {
        const ro = new ResizeObserver(onResize);
        ro.observe(viewport);
      }

      scheduleRender();
    }
  }

  /* ========================================================================
     2. Header Scroll State, Smooth Anchor Nav & Scroll-Spy Active Pill
     ======================================================================== */
  const header = document.getElementById('site-header');
  const menuToggle = document.getElementById('menu-toggle');
  const mobileNav = document.getElementById('mobile-nav');
  const navLinks = Array.from(document.querySelectorAll('.nav-pill .nav-link'));
  const spySections = ['about', 'projects', 'services', 'testimonials', 'contact']
    .map((id) => document.getElementById(id))
    .filter(Boolean);

  let menuOpenScrollY = 0;

  function updateHeaderScrollState() {
    if (!header) return;
    header.classList.toggle('is-scrolled', window.scrollY > 40);
    if (stage && viewport && window.scrollY < stage.offsetHeight - viewport.clientHeight * 0.5) {
      navLinks.forEach((link) => link.classList.remove('is-active'));
    }
    if (mobileNav && mobileNav.classList.contains('is-open') && Math.abs(window.scrollY - menuOpenScrollY) > 120) {
      setMobileMenu(false);
    }
  }

  updateHeaderScrollState();
  window.addEventListener('scroll', updateHeaderScrollState, { passive: true });

  function setMobileMenu(open) {
    if (!menuToggle || !mobileNav) return;
    if (open) menuOpenScrollY = window.scrollY;
    menuToggle.setAttribute('aria-expanded', String(open));
    mobileNav.setAttribute('aria-hidden', String(!open));
    mobileNav.classList.toggle('is-open', open);
  }

  if (menuToggle) {
    menuToggle.addEventListener('click', () => {
      const isOpen = menuToggle.getAttribute('aria-expanded') === 'true';
      setMobileMenu(!isOpen);
    });
  }

  document.addEventListener('click', (event) => {
    if (!header || !mobileNav || !mobileNav.classList.contains('is-open')) return;
    if (!header.contains(event.target)) {
      setMobileMenu(false);
    }
  });

  document.querySelectorAll('a[href^="#"]').forEach((anchor) => {
    anchor.addEventListener('click', (event) => {
      const href = anchor.getAttribute('href');
      if (!href || href.length < 2) return;
      const target = document.querySelector(href);
      if (!target) return;
      event.preventDefault();
      setMobileMenu(false);
      target.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' });
    });
  });

  if (spySections.length > 0 && navLinks.length > 0 && typeof IntersectionObserver === 'function') {
    const spyObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            const id = entry.target.id;
            navLinks.forEach((link) => {
              link.classList.toggle('is-active', link.getAttribute('href') === `#${id}`);
            });
          }
        }
      },
      { rootMargin: '-38% 0px -52% 0px', threshold: 0 }
    );
    spySections.forEach((section) => spyObserver.observe(section));
  }

  /* ========================================================================
     3. Scroll-Reveal Entrances
     ======================================================================== */
  const revealEls = Array.from(document.querySelectorAll('.reveal'));
  if (revealEls.length > 0) {
    if (reduceMotion || typeof IntersectionObserver !== 'function') {
      revealEls.forEach((el) => el.classList.add('is-visible'));
    } else {
      const revealObserver = new IntersectionObserver(
        (entries, obs) => {
          for (const entry of entries) {
            if (entry.isIntersecting) {
              entry.target.classList.add('is-visible');
              obs.unobserve(entry.target);
            }
          }
        },
        { rootMargin: '0px 0px -8% 0px', threshold: 0.1 }
      );
      revealEls.forEach((el) => revealObserver.observe(el));
    }
  }

  /* ========================================================================
     4. Project Case Study & Start-a-Project Modals
     ======================================================================== */
  const PROJECT_DATA = {
    apexlegal: {
      tag: 'Web Design',
      title: 'Apex Legal — Consultation Landing Page',
      desc: 'Reference concept for a private law practice featuring authoritative typography, trust-first social proof, and a frictionless consultation booking flow tailored for high-intent visitors.',
      outcome: 'Concept Showcase',
      timeline: '2 weeks est.',
    },
    pulsemed: {
      tag: 'Web Development',
      title: 'PulseMed — Mobile Scheduling Website',
      desc: 'Mobile-first healthcare scheduling concept guiding patients cleanly from discovery to recurring bookings with crisp hierarchy, refill alerts, and fast page transitions.',
      outcome: 'Concept Showcase',
      timeline: '3 weeks est.',
    },
    novaflow: {
      tag: 'UI/UX & Dev',
      title: 'NovaFlow — SaaS Growth Platform',
      desc: 'Energetic B2B analytics launch site reference uniting product education, crisp interactive charts, pricing clarity, and self-serve demo signup conversion paths.',
      outcome: 'Concept Showcase',
      timeline: '4 weeks est.',
    },
    aurelia: {
      tag: 'Interactive Motion',
      title: 'Aurelia — Luxury Watch Showcase',
      desc: 'Scroll-driven cinematic product launch reference pairing dark amber studio art direction with frame-synced storytelling and smooth spring-damped transitions.',
      outcome: 'Concept Showcase',
      timeline: '3.5 weeks est.',
    },
    fintrack: {
      tag: 'Full-Stack UI',
      title: 'FinTrack — Personal Finance Web App',
      desc: 'Minimal fintech dashboard UI reference designed for tracking cashflow, portfolio performance, budgets, and savings goals clearly on desktop and mobile.',
      outcome: 'Concept Showcase',
      timeline: '4 weeks est.',
    },
    brewcraft: {
      tag: 'E-Commerce',
      title: 'BrewCraft — D2C Coffee Roastery Store',
      desc: 'Warm editorial D2C storefront reference crafted for specialty coffee drops, roast filtering, subscription bundles, and low-friction mobile checkout.',
      outcome: 'Concept Showcase',
      timeline: '3 weeks est.',
    },
  };

  const projectModal = document.getElementById('project-modal');
  const contactModal = document.getElementById('contact-modal');
  const projectModalTag = document.getElementById('project-modal-tag');
  const projectModalTitle = document.getElementById('project-modal-title');
  const projectModalDesc = document.getElementById('project-modal-desc');
  const projectModalOutcome = document.getElementById('project-modal-outcome');
  const projectModalTimeline = document.getElementById('project-modal-timeline');

  const inquiryForm = document.getElementById('inquiry-form');
  const formError = document.getElementById('form-error');
  const formSuccess = document.getElementById('form-success');

  /** @type {HTMLElement | null} */
  let lastFocusedEl = null;

  function openModal(modal) {
    if (!modal) return;
    lastFocusedEl = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    modal.classList.add('is-open');
    modal.setAttribute('aria-hidden', 'false');
    document.body.classList.add('modal-open');

    const closeBtn = modal.querySelector('[data-close-modal]');
    if (closeBtn instanceof HTMLElement) closeBtn.focus();
  }

  function closeModal(modal) {
    if (!modal) return;
    modal.classList.remove('is-open');
    modal.setAttribute('aria-hidden', 'true');
    if (!document.querySelector('.modal-backdrop.is-open')) {
      document.body.classList.remove('modal-open');
    }
    if (lastFocusedEl) {
      lastFocusedEl.focus();
      lastFocusedEl = null;
    }
  }

  document.querySelectorAll('.project-card[data-project] .project-trigger').forEach((btn) => {
    btn.addEventListener('click', () => {
      const card = btn.closest('.project-card');
      const key = card ? card.getAttribute('data-project') : '';
      const info = key ? PROJECT_DATA[key] : null;
      if (!info || !projectModal) return;

      if (projectModalTag) projectModalTag.textContent = info.tag;
      if (projectModalTitle) projectModalTitle.textContent = info.title;
      if (projectModalDesc) projectModalDesc.textContent = info.desc;
      if (projectModalOutcome) projectModalOutcome.textContent = info.outcome;
      if (projectModalTimeline) projectModalTimeline.textContent = info.timeline;

      openModal(projectModal);
    });
  });

  document.querySelectorAll('[data-open-contact]').forEach((btn) => {
    btn.addEventListener('click', () => {
      setMobileMenu(false);
      const closeFirstId = btn.getAttribute('data-close-first');
      if (closeFirstId) {
        const firstModal = document.getElementById(closeFirstId);
        if (firstModal) closeModal(firstModal);
      }
      if (inquiryForm && formSuccess && formError) {
        inquiryForm.hidden = false;
        formSuccess.hidden = true;
        formError.textContent = '';
      }
      openModal(contactModal);
    });
  });

  document.querySelectorAll('.modal-backdrop').forEach((backdrop) => {
    backdrop.addEventListener('click', (event) => {
      if (event.target === backdrop) closeModal(backdrop);
    });
    backdrop.querySelectorAll('[data-close-modal]').forEach((btn) => {
      btn.addEventListener('click', () => closeModal(backdrop));
    });
  });

  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    setMobileMenu(false);
    document.querySelectorAll('.modal-backdrop.is-open').forEach((modal) => closeModal(modal));
  });

  if (inquiryForm && formError && formSuccess) {
    inquiryForm.addEventListener('submit', (event) => {
      event.preventDefault();
      const nameInput = document.getElementById('inq-name');
      const emailInput = document.getElementById('inq-email');
      const detailsInput = document.getElementById('inq-details');

      const name = nameInput instanceof HTMLInputElement ? nameInput.value.trim() : '';
      const email = emailInput instanceof HTMLInputElement ? emailInput.value.trim() : '';
      const details = detailsInput instanceof HTMLTextAreaElement ? detailsInput.value.trim() : '';

      if (!name) {
        formError.textContent = 'Please enter your name.';
        if (nameInput instanceof HTMLElement) nameInput.focus();
        return;
      }
      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        formError.textContent = 'Please enter a valid email address.';
        if (emailInput instanceof HTMLElement) emailInput.focus();
        return;
      }
      if (details.length < 10) {
        formError.textContent = 'Please add a short note about your project (10+ characters).';
        if (detailsInput instanceof HTMLElement) detailsInput.focus();
        return;
      }

      formError.textContent = '';
      inquiryForm.hidden = true;
      formSuccess.hidden = false;
      inquiryForm.reset();
    });
  }
})();
