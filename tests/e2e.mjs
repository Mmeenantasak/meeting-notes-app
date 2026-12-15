import { chromium } from 'playwright';

const BASE_URL = process.env.TEST_URL || 'http://127.0.0.1:4173/';

const results = [];
function assert(cond, msg) {
  if (!cond) throw new Error(`ASSERTION FAILED: ${msg}`);
}

async function runCase(name, fn) {
  const start = Date.now();
  try {
    await fn();
    const ms = Date.now() - start;
    results.push({ name, ok: true, ms });
    console.log(`PASS  [${ms}ms] ${name}`);
  } catch (err) {
    const ms = Date.now() - start;
    results.push({ name, ok: false, ms, error: err?.message || String(err) });
    console.error(`FAIL  [${ms}ms] ${name}\n      -> ${err?.message || err}`);
  }
}

const browser = await chromium.launch({ headless: true });

try {
  // ── Desktop Context (1280x800) ──
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();

  const pageErrors = [];
  const consoleErrors = [];
  page.on('pageerror', err => pageErrors.push(err.message));
  page.on('console', msg => {
    if (msg.type() === 'error') {
      const txt = msg.text();
      // Ignore expected network/Firebase noise in isolated CI environment
      if (!/gstatic|firebase|googleapis|ERR_INTERNET_DISCONNECTED|Failed to load resource/i.test(txt)) {
        consoleErrors.push(txt);
      }
    }
  });

  await runCase('1. Load app with zero runtime/JS errors & verify Email/Password login UI', async () => {
    await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#login-screen', { state: 'visible' });
    await page.click('#login-email-toggle-btn');
    await page.waitForSelector('#login-email-box:not(.hidden)');
    assert(await page.isVisible('#login-email-input'), 'Email input not visible');
    assert(await page.isVisible('#login-password-input'), 'Password input not visible');
    assert(await page.isVisible('#login-reset-pw-btn'), 'Reset password link not visible');
    assert(pageErrors.length === 0, `Page errors on load: ${pageErrors.join(' | ')}`);
  });

  await runCase('2. Enter Guest/Local Mode & load 35 default committees', async () => {
    await page.click('#login-guest-btn');
    await page.waitForSelector('#app-container', { state: 'visible' });
    await page.click('#btn-committee');
    await page.waitForSelector('#dd-committee:not(.hidden)');
    const commCount = await page.locator('#dd-committee .dd-item:not(.add-new)').count();
    assert(commCount >= 35, `Expected >= 35 default committees, got ${commCount}`);
    // Close dropdown by picking first committee (triggers create-session-modal for empty committee)
    await page.locator('#dd-committee .dd-item:not(.add-new)').first().click();
    await page.waitForSelector('#create-session-modal:not(.hidden)');
  });

  await runCase('3. Create Session (custom number 15, 09:30-12:00, room CB 405, start part 5)', async () => {
    await page.fill('#new-session-number', '15');
    await page.fill('#new-session-date', '2026-11-13');
    await page.fill('#new-session-time', '09:30');
    await page.fill('#new-session-end-time', '12:00');
    await page.fill('#new-session-room', 'CB 405');
    await page.fill('#new-session-start-part', '5');
    await page.click('#create-session-save');
    await page.waitForSelector('#create-session-modal', { state: 'hidden' });

    const sessLbl = (await page.textContent('#lbl-session')).trim();
    const partLbl = (await page.textContent('#lbl-part')).trim();
    assert(sessLbl === 'ครั้งที่ 15', `Expected ครั้งที่ 15, got ${sessLbl}`);
    assert(partLbl === 'ตอนที่ 5', `Expected ตอนที่ 5, got ${partLbl}`);

    // Verify dropdown shows time range & room
    await page.click('#btn-session');
    await page.waitForSelector('#dd-session:not(.hidden)');
    const ddText = await page.textContent('#dd-session');
    assert(ddText.includes('09:30–12:00 น.'), `Dropdown missing time range: ${ddText}`);
    assert(ddText.includes('CB 405'), `Dropdown missing room: ${ddText}`);

    // Test Edit Session Modal open + Escape close + × close
    await page.locator('#dd-session .dd-edit-btn').first().click();
    await page.waitForSelector('#edit-session-modal:not(.hidden)');
    assert((await page.inputValue('#edit-session-end-time')) === '12:00', 'Edit modal endTime mismatch');
    await page.keyboard.press('Escape');
    await page.waitForSelector('#edit-session-modal', { state: 'hidden' });
  });

  await runCase('4. Verify History search finds room & time range', async () => {
    await page.click('#hamburger-btn');
    await page.waitForSelector('#hamburger-menu.open');
    await page.click('#open-history-btn');
    await page.waitForSelector('#history-modal:not(.hidden)');
    await page.fill('#history-list input.db-search', 'CB 405');
    const histText = await page.textContent('#history-list');
    assert(histText.includes('CB 405') && histText.includes('09:30–12:00 น.'), `History search failed: ${histText}`);
    await page.click('#history-modal .modal-close');
    await page.waitForSelector('#history-modal', { state: 'hidden' });
  });

  await runCase('5. Create Part with custom part number (ตอนที่ 9)', async () => {
    await page.click('#btn-part');
    await page.waitForSelector('#dd-part:not(.hidden)');
    await page.locator('#dd-part .dd-item.add-new', { hasText: 'กำหนดเลขตอนเอง' }).click();
    await page.waitForSelector('#edit-number-modal:not(.hidden)');
    await page.fill('#edit-number-input', '9');
    await page.click('#edit-number-save');
    await page.waitForSelector('#edit-number-modal', { state: 'hidden' });
    const partLbl = (await page.textContent('#lbl-part')).trim();
    assert(partLbl === 'ตอนที่ 9', `Expected ตอนที่ 9, got ${partLbl}`);
  });

  await runCase('6. Theme switcher (Aqua Splash / Light / Dark), color-scheme & opaque menus', async () => {
    await page.click('#hamburger-btn');
    await page.waitForSelector('#hamburger-menu.open');

    // Switch to Aqua Splash
    await page.click('#theme-pills [data-theme="aqua"]');
    const aquaCheck = await page.evaluate(() => ({
      hasClass: document.body.classList.contains('theme-aqua'),
      colorScheme: document.documentElement.style.colorScheme,
      menuBg: getComputedStyle(document.getElementById('hamburger-menu')).backgroundColor
    }));
    assert(aquaCheck.hasClass, 'theme-aqua class not applied');
    assert(aquaCheck.colorScheme === 'light', `Expected light colorScheme for aqua, got ${aquaCheck.colorScheme}`);
    assert(!aquaCheck.menuBg.includes('rgba(') || aquaCheck.menuBg.endsWith(', 1)'), `Menu not opaque: ${aquaCheck.menuBg}`);

    // Switch to Warm Paper (Cream & Olive)
    await page.click('#theme-pills [data-theme="paper"]');
    const paperCheck = await page.evaluate(() => ({
      hasClass: document.body.classList.contains('theme-paper'),
      colorScheme: document.documentElement.style.colorScheme,
      bgStart: getComputedStyle(document.body).getPropertyValue('--bg-gradient-start').trim().toUpperCase(),
      accent: getComputedStyle(document.body).getPropertyValue('--accent-color').trim().toUpperCase()
    }));
    assert(paperCheck.hasClass, 'theme-paper class not applied');
    assert(paperCheck.colorScheme === 'light', `Expected light colorScheme for paper, got ${paperCheck.colorScheme}`);
    assert(paperCheck.bgStart === '#F8F0DD', `Expected #F8F0DD paper bg, got ${paperCheck.bgStart}`);
    assert(paperCheck.accent === '#4C7424', `Expected #4C7424 olive accent, got ${paperCheck.accent}`);

    // Switch font to IBM Plex Sans Thai
    await page.selectOption('#font-family-select', 'IBM Plex Sans Thai');
    const appFont = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--app-font'));
    assert(appFont.includes('IBM Plex Sans Thai'), `Font did not switch: ${appFont}`);

    // Switch back to Dark and check color-scheme
    await page.click('#theme-pills [data-theme="dark"]');
    const darkScheme = await page.evaluate(() => document.documentElement.style.colorScheme);
    assert(darkScheme === 'dark', `Expected dark colorScheme, got ${darkScheme}`);
    await page.click('#menu-overlay');
  });

  await runCase('7. Offline Thai name extractor (rejects นายกสมาคม + fragments) & auto-dedup', async () => {
    await page.click('#hamburger-btn');
    await page.click('#ai-smart-add-btn');
    await page.waitForSelector('#bulk-add-modal:not(.hidden)');

    const sampleScan = [
      'นายประเสริฐ วชิรเขื่อนขันธ์',
      '๒) นางสาวกัญญาณัฏฐ์ อ่อนศรี',
      '๓) นางสาวสาวิตรี คงแหง',
      '๔) นางสาวณัฐธนิสชา ปิ่นสุข',
      'เลขาธิ',
      'ที่ปรึก',
      'หัวหน้',
      'เจ้าหา',
      '๑๒)นายกสมาคมเทศบาลนครและเมือง มอบหมู',
      '- นายชลธี ยังตรง',
      '- นายชลธี ยังตรง',
      'เลขาร์',
      '๑๓) นายกสมาคมองค์การบริหารส่วนตำบลแห่'
    ].join('\n');

    await page.fill('#bulk-textarea', sampleScan);
    await page.click('#offline-extract-btn');
    await page.waitForSelector('#extract-preview-box.visible');

    const extracted = await page.locator('#extract-preview-list input[type="text"]').evaluateAll(els => els.map(e => e.value));
    assert(extracted.length === 5, `Expected 5 clean names, got ${extracted.length}: ${JSON.stringify(extracted)}`);
    assert(!extracted.some(n => n.includes('นายกสมาคม')), `False positive นายกสมาคม leaked: ${JSON.stringify(extracted)}`);
    assert(extracted.includes('นายชลธี ยังตรง'), `Missing นายชลธี ยังตรง: ${JSON.stringify(extracted)}`);

    const beforeCount = await page.locator('#participants-grid .participant-box').count();
    await page.click('#bulk-confirm');
    await page.waitForSelector('#bulk-add-modal', { state: 'hidden' });
    const afterCount = await page.locator('#participants-grid .participant-box').count();
    assert(afterCount === beforeCount + 5, `Expected ${beforeCount + 5} participants, got ${afterCount}`);

    // Re-open and test auto-dedup on plain bulk paste + preview auto-uncheck
    await page.click('#hamburger-btn');
    await page.click('#bulk-add-btn');
    await page.fill('#bulk-textarea', 'นายชลธี ยังตรง\nนายชลธี ยังตรง\nนายสมชาย ใหม่เอี่ยม');
    await page.click('#bulk-confirm');
    await page.waitForSelector('#bulk-add-modal', { state: 'hidden' });
    const afterDedupCount = await page.locator('#participants-grid .participant-box').count();
    assert(afterDedupCount === afterCount + 1, `Auto-dedup failed: expected ${afterCount + 1}, got ${afterDedupCount}`);
  });

  await runCase('8. Speaker insertion spacing, iOS AutoFill placeholder guard, & .doc filename format', async () => {
    const placeholder = await page.getAttribute('#transcript-textarea', 'placeholder');
    assert(!placeholder.includes('ชื่อ'), `Placeholder still contains ชื่อ (triggers iOS AutoFill): ${placeholder}`);

    // Click first participant box to insert speaker line
    await page.locator('#participants-grid .participant-box').first().click();
    const taVal = await page.inputValue('#transcript-textarea');
    assert(taVal.endsWith(':  '), `Speaker line should end with ':  ', got ${JSON.stringify(taVal)}`);

    // Append text and intercept .doc download filename
    await page.fill('#transcript-textarea', taVal + 'ทดสอบข้อความบันทึกการประชุม');
    await page.evaluate(() => {
      window.__capturedDownloadName = '';
      const origClick = HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click = function () {
        if (this.download) window.__capturedDownloadName = this.download;
        return origClick.call(this);
      };
    });
    await page.click('#hamburger-btn');
    await page.click('#download-btn');
    const dlName = await page.evaluate(() => window.__capturedDownloadName);
    assert(dlName.endsWith('13 พ.ย.69 ตอนที่ 9.doc'), `Unexpected .doc filename: ${dlName}`);
    assert(!dlName.includes('ครั้งที่') && !dlName.includes('_'), `Filename should not contain ครั้งที่ or _: ${dlName}`);
  });

  await runCase('9. Content font size shrinks cleanly below 90% down to 60%', async () => {
    await page.click('#hamburger-btn');
    await page.waitForSelector('#hamburger-menu.open');
    const fs100 = await page.evaluate(() => parseFloat(getComputedStyle(document.getElementById('transcript-textarea')).fontSize));
    await page.click('#text-zoom-dec'); // 90%
    await page.click('#text-zoom-dec'); // 80%
    const fs80 = await page.evaluate(() => parseFloat(getComputedStyle(document.getElementById('transcript-textarea')).fontSize));
    await page.click('#text-zoom-dec'); // 70%
    await page.click('#text-zoom-dec'); // 60%
    const fs60 = await page.evaluate(() => parseFloat(getComputedStyle(document.getElementById('transcript-textarea')).fontSize));
    const lbl60 = await page.textContent('#text-zoom-display');
    assert(lbl60 === '60%', `Expected 60% label, got ${lbl60}`);
    assert(fs80 < fs100 - 2 && fs80 < 15, `Expected 80% fontSize < 15px, got ${fs80}px (100% was ${fs100}px)`);
    assert(fs60 < fs80 - 2 && fs60 < 12, `Expected 60% fontSize < 12px, got ${fs60}px (80% was ${fs80}px)`);
    // Restore to 100%
    for (let i = 0; i < 4; i++) await page.click('#text-zoom-inc');
    await page.click('#menu-overlay');
  });

  await runCase('10. Collapsible top header bar collapses and restores cleanly', async () => {
    await page.click('#header-collapse-btn');
    await page.waitForSelector('#app-container.header-collapsed');
    assert(await page.isVisible('#collapsed-header-bar'), 'Collapsed header bar not visible');
    const summary = await page.textContent('#collapsed-hdr-summary');
    assert(summary.includes('ครั้งที่ 15') && summary.includes('ตอนที่ 9'), `Collapsed summary mismatch: ${summary}`);
    await page.click('#collapsed-header-bar');
    await page.waitForSelector('#app-container:not(.header-collapsed)');
  });

  await runCase('11. iPhone 11 Portrait (414x896): Seating mode, collapsible controls, & multi-add AC', async () => {
    await page.setViewportSize({ width: 414, height: 896 });
    await page.click('#quick-layout-btn');
    await page.waitForSelector('#app-container.seating-mode');
    assert(await page.isVisible('.seating-collapse-btn'), 'Seating collapse button not visible on iPhone portrait');

    // Toggle collapse
    await page.click('.seating-collapse-btn');
    assert(await page.evaluate(() => document.getElementById('seating-panel').classList.contains('controls-collapsed')), 'Seating controls did not collapse');
    await page.click('.seating-collapse-btn');
    assert(await page.evaluate(() => !document.getElementById('seating-panel').classList.contains('controls-collapsed')), 'Seating controls did not expand');

    // Click an empty seat to open seating-assign-modal & test autocomplete
    await page.locator('.seat-card:not(.filled)').first().click();
    await page.waitForSelector('#seating-assign-modal:not(.hidden)');
    await page.fill('#seating-multi-textarea', 'ชลธี');
    await page.waitForSelector('#seating-multi-ac-list', { state: 'visible' });
    const acText = await page.textContent('#seating-multi-ac-list');
    assert(acText.includes('นายชลธี ยังตรง'), `Seating autocomplete missing match: ${acText}`);
    await page.keyboard.press('Escape');
    await page.waitForSelector('#seating-assign-modal', { state: 'hidden' });
  });

  await runCase('12. iPhone 11 4x-CPU Stress Test: 25,000+ Thai chars smooth typing, folding & zero data loss', async () => {
    await page.setViewportSize({ width: 414, height: 896 });
    // Switch back to list/cards mode to exercise standard speaker + typing flow cleanly
    await page.click('#quick-layout-btn');
    await page.waitForSelector('#app-container:not(.seating-mode)');

    // Build a realistic 300-line (~26,000+ char) Thai parliamentary transcript
    const sampleLines = [];
    for (let i = 1; i <= 300; i++) {
      sampleLines.push(`นายชลธี ยังตรง  :  การพิจารณาร่างพระราชบัญญัติและงบประมาณรายจ่ายประจำปีงบประมาณรายการที่ ${i} ขอเสนอให้คณะกรรมาธิการพิจารณาปรับปรุงรายละเอียดตามระเบียบ`);
    }
    const fullSample = sampleLines.join('\n');
    assert(fullSample.length > 25000, `Expected >25k chars sample, got ${fullSample.length}`);

    await page.evaluate((txt) => window.__mnPerfApi.setFullText(txt), fullSample);
    await page.waitForSelector('#transcript-fold-bar.visible');

    const initState = await page.evaluate(() => ({
      isFolded: window.__mnPerfApi.isFolded(),
      activeLen: window.__mnPerfApi.getActiveLen(),
      archivedLen: window.__mnPerfApi.getArchivedLen(),
      archivedLines: window.__mnPerfApi.getArchivedLines(),
      fullLen: window.__mnPerfApi.getFullText().length,
      exactMatch: window.__mnPerfApi.getFullText() === undefined ? false : true,
      fullText: window.__mnPerfApi.getFullText()
    }));
    assert(initState.isFolded, 'Expected long 25k transcript to auto-fold on iPhone 11 viewport');
    assert(initState.activeLen > 0 && initState.activeLen < 2400, `Live textarea should stay compact (<2400), got ${initState.activeLen}`);
    assert(initState.fullText === fullSample, `Lossless check failed on initial fold (${initState.fullLen} vs ${fullSample.length})`);

    // Enable 4x CPU throttling via CDP to simulate mobile A13 sustained load
    const cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });

    let interimStats, speakerStats, typingAvgMs;
    try {
      // Benchmark A: 15 rapid interim dictation updates must NOT mutate textarea.value
      interimStats = await page.evaluate(() => {
        const taEl = document.getElementById('transcript-textarea');
        const beforeVal = taEl.value;
        const times = [];
        for (let i = 1; i <= 15; i++) {
          const t0 = performance.now();
          window.__mnPerfApi.simulateInterim(`กำลังถอดเสียงพูดต่อเนื่องประโยคที่ ${i} ของผู้ชี้แจง`);
          times.push(performance.now() - t0);
        }
        const barVisible = document.getElementById('interim-preview-bar').classList.contains('visible');
        const unchanged = taEl.value === beforeVal;
        return {
          avg: times.reduce((a, b) => a + b, 0) / times.length,
          max: Math.max(...times),
          barVisible,
          unchanged
        };
      });
      assert(interimStats.barVisible, 'Interim preview bar did not appear during dictation');
      assert(interimStats.unchanged, 'Interim dictation mutated textarea.value instead of pinned bar!');
      assert(interimStats.avg < 15, `Interim dictation too slow under 4x CPU: avg=${interimStats.avg.toFixed(1)}ms`);

      // Benchmark B: 10 rapid speaker taps + 10 finalized Thai sentences
      speakerStats = await page.evaluate(() => {
        const box = document.querySelector('#participants-grid .participant-box');
        const times = [];
        for (let i = 1; i <= 10; i++) {
          const t0 = performance.now();
          box.click();
          window.__mnPerfApi.simulateFinal(`ข้อความอภิปรายเพิ่มเติมรอบที่ ${i} ที่บันทึกต่อท้ายขณะประชุมจริง`);
          times.push(performance.now() - t0);
        }
        return {
          avg: times.reduce((a, b) => a + b, 0) / times.length,
          max: Math.max(...times),
          activeLen: window.__mnPerfApi.getActiveLen(),
          fullLen: window.__mnPerfApi.getFullText().length
        };
      });
      assert(speakerStats.activeLen < 2600, `Live textarea grew too large after 10 turns: ${speakerStats.activeLen}`);
      assert(speakerStats.avg < 40, `Speaker+finalized turn too slow under 4x CPU: avg=${speakerStats.avg.toFixed(1)}ms`);

      // Benchmark C: Live typing 30 Thai chars at end under 4x CPU throttling
      const taLoc = page.locator('#transcript-textarea');
      await taLoc.focus();
      const typedPhrase = 'ทดสอบพิมพ์ภาษาไทยต่อเนื่องลื่นๆ';
      const tTypeStart = Date.now();
      await page.keyboard.type(typedPhrase, { delay: 0 });
      const typeElapsed = Date.now() - tTypeStart;
      typingAvgMs = typeElapsed / typedPhrase.length;
      const fullAfterType = await page.evaluate(() => window.__mnPerfApi.getFullText());
      assert(fullAfterType.endsWith(typedPhrase), 'Typed Thai characters were dropped or misordered');
      assert(fullAfterType.includes('รายการที่ 1 '), 'Original first line was lost after folding!');
      assert(fullAfterType.includes('รอบที่ 10 '), 'Newly appended turn 10 was lost!');
      assert(typingAvgMs < 50, `Typing latency too high under 4x CPU: ${typingAvgMs.toFixed(1)}ms/char`);
    } finally {
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
      await cdp.detach();
    }

    // Verify Expand All restores 100% byte-for-byte, and Re-Fold collapses cleanly again
    const expectedFull = await page.evaluate(() => window.__mnPerfApi.getFullText());
    await page.click('#transcript-fold-toggle-btn'); // Expand All
    const expandedVal = await page.inputValue('#transcript-textarea');
    assert(expandedVal === expectedFull, `Expand All mismatch (${expandedVal.length} vs ${expectedFull.length})`);
    assert(await page.evaluate(() => !window.__mnPerfApi.isFolded()), 'Should not be folded after Expand All');

    await page.click('#transcript-fold-toggle-btn'); // Re-Fold
    assert(await page.evaluate(() => window.__mnPerfApi.isFolded()), 'Should re-fold after clicking พับกลับ');
    assert(await page.evaluate(() => window.__mnPerfApi.getFullText()) === expectedFull, 'Re-Fold altered full text!');

    console.log(`      ↳ 4x-CPU Metrics (26k+ Thai chars): interim avg=${interimStats.avg.toFixed(2)}ms, speaker+final avg=${speakerStats.avg.toFixed(2)}ms, typing=${typingAvgMs.toFixed(2)}ms/char, live-box=${speakerStats.activeLen} chars`);
  });

  await runCase('13. Dedicated iPhone 11 UA Context: Auto Lite Mode, 1.6k-char micro-fold, 4x-CPU typing & Backspace', async () => {
    // Confirm desktop/non-iPhone context did NOT auto-enable iPhone Lite Mode
    const desktopLite = await page.evaluate(() => document.body.classList.contains('ios-iphone-lite'));
    assert(!desktopLite, 'Desktop context should NOT have ios-iphone-lite enabled by default');

    const ipCtx = await browser.newContext({
      viewport: { width: 414, height: 896 },
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 27_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.0 Mobile/15E148 Safari/604.1',
      hasTouch: true,
      isMobile: true
    });
    const ipPage = await ipCtx.newPage();
    const ipErrors = [];
    ipPage.on('pageerror', err => ipErrors.push(err.message));

    await ipPage.route('https://www.gstatic.com/**', route => route.abort());
    await ipPage.route('https://fonts.googleapis.com/**', route => route.abort());
    await ipPage.route('https://fonts.gstatic.com/**', route => route.abort());
    await ipPage.route('https://cdnjs.cloudflare.com/**', route => route.abort());

    try {
      await ipPage.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
      await ipPage.click('#login-guest-btn');
      await ipPage.waitForSelector('#app-container', { state: 'visible' });

      const styleCheck = await ipPage.evaluate(() => {
        const taEl = document.getElementById('transcript-textarea');
        const cs = getComputedStyle(taEl);
        return {
          hasLiteClass: document.body.classList.contains('ios-iphone-lite'),
          isLiteApi: window.__mnPerfApi.isIPhoneLite(),
          letterSpacing: cs.letterSpacing,
          fontFamily: cs.fontFamily,
          bg: cs.backgroundColor
        };
      });
      assert(styleCheck.hasLiteClass && styleCheck.isLiteApi, 'iPhone UA did not auto-enable ios-iphone-lite');
      assert(styleCheck.letterSpacing === '0px' || styleCheck.letterSpacing === 'normal', `Expected 0px letter-spacing, got ${styleCheck.letterSpacing}`);
      assert(!styleCheck.bg.includes('rgba(') || styleCheck.bg.endsWith(', 1)'), `iPhone Lite textarea should have opaque bg, got ${styleCheck.bg}`);

      // Load realistic ~1,600-char real parliamentary transcript (exact scale user reported)
      const real1600 = [
        'นายคณิศร์ พึ่งกล่อม  :  ก็คือประตูบ้านก็คือทางเข้าแล้วก็ประตูที่ส่งออกซึ่งภายในการดำเนินการเข้ามาเนี่ยถ้า',
        'ประธาน  :  ต่างประเทศ',
        'นายจักรกริช เรื่องขจร  :  ทบทวนแล้วรึเปล่าก็ไม่ชัดเจนว่าไม่มีกลไกกระทบทุกอย่างก็ขึ้นอยู่กับพัฒนาการ ฝ่ายสารที่เป็นพชนเพราะว่าจาก',
        'ประธาน  :  ',
        'นายสุทัศน์ มีศิริ  :  ประมวลผลสหรัฐอเมริกา สหรัฐกำหนดขั้นตอนยังไงของเขาก็แล้วแต่ว่าชิปตัวนี้ส่งออกหรือไม่ส่งออกมีมาตรการอะไรยังไงเสร็จเรียบร้อยครับเป็นกำหนดการ',
        'ประธาน  :  คือเข้าใจว่าตอนนี้ประเทศเราในทางรัฐบาลนำโดยท่านเอกนิติก็จะมีดาต้าเซ็นเตอร์นะคะที่อาจจะมี',
        'นายศุภรัฒศ์ ศิวะเพ็ชรานาถ สิงหรา ณ อยุทธยา  :  300 เมกะวัตต์',
        'ประธาน  :  ',
        'นางสาวปิยชาติ สอทิพย์  :  สนับสนุน การตรวจสอบไปตลอดห่วงโซ่ธุรกิจเลยนะคะไม่ได้แค่จำกัดแค่',
        'พลวัต จันท์นิยม  :  ',
        'นางจันทมาส รัตนเสรี  :  การควบคุมชิปตัวกระทบกับผู้ประกอบการในอุตสาหกรรมอื่นๆน่ะค่ะคือเราก็จะสอดคล้องกับที่สำนักงานตำรวจแห่งชาติบอกอะค่ะว่าจะต้องมีตัวกฎหมายที่จะทำให้เรา',
        'นางขวัญนภา ผิวนิล  :  ก็อาจจะเสนออย่างนี้ดีไหมคะเพื่อจะเป็นการหาทางออกจากที่เมื่อกี๊ท่านกรรมาธิการได้มีการเสนอแล้วก็ผู้แทนต่างๆด้วยค่ะเพราะ',
        'ประธาน  :  ',
        'นายเมธพลนันทน์ อธิเมธพัฒน์  :  ยื่นเป็นคาบหารือไหม ยัง',
        'เจ้าหน้าที่ฝ่ายเลขานุการ  :  ',
        'นายจักรกริช เรื่องขจร  :  คงต้องเริ่มจากคำว่ากลไกมีในแง่ควบคุมแต่ว่าเพื่อให้ได้ผลเร็วระยะสั้นไม่ว่าจะเป็น',
        'ประธาน  :  จะมีชี้แจงเพิ่มเติมมั้ยคะหรือว่าท่านไหนจะมีคำถามเพิ่มเติมมั้ยคะ',
        'พล.ต.ต.นิเวศน์ อาภาวศิน  :  อำนาจตามกฎหมายคือกระทรวงพาณิชย์และกระทรวงพาณิชย์ควรจะต้องเป็นเจ้าภาพเพราะเป็นคนออกเพราะฉะนั้น',
        'เจ้าหน้าที่ฝ่ายเลขานุการ  :  ฉบับเห็นชอบ'
      ].join('\n');

      await ipPage.evaluate((txt) => window.__mnPerfApi.setFullText(txt), real1600);
      await ipPage.waitForSelector('#transcript-fold-bar.visible');
      const foldCheck = await ipPage.evaluate(() => ({
        isFolded: window.__mnPerfApi.isFolded(),
        activeLen: window.__mnPerfApi.getActiveLen(),
        fullText: window.__mnPerfApi.getFullText()
      }));
      assert(foldCheck.isFolded, '1,600-char text MUST micro-fold on iPhone Lite Mode!');
      assert(foldCheck.activeLen <= 400, `Expected iPhone active box <= 400 chars, got ${foldCheck.activeLen}`);
      assert(foldCheck.fullText === real1600, '1,600-char micro-fold lost characters!');

      // 4x CPU throttle test: rapid typing + rapid Backspace
      const ipCdp = await ipCtx.newCDPSession(ipPage);
      await ipCdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
      let typeMsPerKey = 0, bsMsPerKey = 0;
      try {
        await ipPage.focus('#transcript-textarea');
        const addStr = ' เพิ่มเติมรายละเอียดมติที่ประชุม';
        const t1 = Date.now();
        await ipPage.keyboard.type(addStr, { delay: 0 });
        typeMsPerKey = (Date.now() - t1) / addStr.length;

        const t2 = Date.now();
        for (let i = 0; i < 12; i++) await ipPage.keyboard.press('Backspace');
        bsMsPerKey = (Date.now() - t2) / 12;

        const afterEdit = await ipPage.evaluate(() => window.__mnPerfApi.getFullText());
        assert(afterEdit === real1600 + addStr.slice(0, -12), `Typing/Backspace mismatch on iPhone: ended with ${JSON.stringify(afterEdit.slice(-30))}`);
        assert(typeMsPerKey < 40, `iPhone typing too slow: ${typeMsPerKey.toFixed(1)}ms/key`);
        assert(bsMsPerKey < 40, `iPhone Backspace too slow: ${bsMsPerKey.toFixed(1)}ms/key`);
      } finally {
        await ipCdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
        await ipCdp.detach();
      }

      // Toggle iPhone Lite Mode OFF and back ON in menu
      await ipPage.click('#hamburger-btn');
      await ipPage.waitForSelector('#hamburger-menu.open');
      await ipPage.click('#iphone-lite-toggle');
      assert(await ipPage.evaluate(() => !document.body.classList.contains('ios-iphone-lite')), 'Failed to toggle Lite Mode OFF');
      await ipPage.click('#iphone-lite-toggle');
      assert(await ipPage.evaluate(() => document.body.classList.contains('ios-iphone-lite')), 'Failed to toggle Lite Mode back ON');
      assert(ipErrors.length === 0, `iPhone context had page errors: ${ipErrors.join(' | ')}`);

      console.log(`      ↳ iPhone 11 UA 4x-CPU (1.6k real sample): active-box=${foldCheck.activeLen} chars, type=${typeMsPerKey.toFixed(2)}ms/key, backspace=${bsMsPerKey.toFixed(2)}ms/key`);
    } finally {
      await ipCtx.close();
    }
  });

  await runCase('14. Unknown Speaker [รอชื่อ] + Replace-All, Thai Phonetic Fuzzy Search, & Redesigned Settings Drawer', async () => {
    // Switch back to desktop viewport cleanly
    await page.setViewportSize({ width: 1280, height: 800 });

    // 1) Thai Phonetic Fuzzy Search: misheard spelling 'กันยานัด' must match 'นางสาวกัญญาณัฏฐ์ อ่อนศรี'
    await page.fill('#participants-search', 'กันยานัด');
    const visibleAfterFuzzy = await page.locator('#participants-grid .participant-box').evaluateAll(els =>
      els.filter(el => el.style.display !== 'none').map(el => el.querySelector('h3')?.textContent || '')
    );
    assert(visibleAfterFuzzy.some(n => n.includes('กัญญาณัฏฐ์')), `Thai phonetic search failed for กันยานัด: ${JSON.stringify(visibleAfterFuzzy)}`);
    await page.click('#participants-search-clear');

    // 2) Create [รอชื่อ: มานพ กรมส่งเสริม] via Speaker Lookup Modal & insert twice into transcript
    await page.click('#quick-lookup-speaker-btn');
    await page.waitForSelector('#speaker-lookup-modal:not(.hidden)');
    await page.fill('#lookup-query-input', 'มานพ กรมส่งเสริม');
    await page.click('#lookup-create-pending-btn');
    await page.waitForSelector('#speaker-lookup-modal', { state: 'hidden' });

    const pendingCard = page.locator('#participants-grid .participant-box.pending-speaker').first();
    assert(await pendingCard.isVisible(), 'Pending speaker card not created');
    await pendingCard.click(); // insert 2nd time
    const beforeReplaceFull = await page.evaluate(() => window.__mnPerfApi.getFullText());
    const occurrencesBefore = (beforeReplaceFull.match(/\[รอชื่อ: มานพ กรมส่งเสริม\]/g) || []).length;
    assert(occurrencesBefore >= 2, `Expected >=2 pending tags in transcript, got ${occurrencesBefore}`);

    // 3) Click 'สืบชื่อ' chip on pending card -> verify resolve banner + local fuzzy match (0 API)
    await pendingCard.locator('.pending-resolve-chip').click();
    await page.waitForSelector('#speaker-lookup-modal:not(.hidden)');
    assert(await page.isVisible('#lookup-resolve-banner.visible'), 'Resolve banner did not appear');
    const prefilledQ = await page.inputValue('#lookup-query-input');
    assert(prefilledQ === 'มานพ กรมส่งเสริม', `Expected prefilled hint, got ${prefilledQ}`);

    // Verify 0-API local fuzzy search inside lookup modal finds 'นางสาวกัญญาณัฏฐ์ อ่อนศรี' when typing 'กันยานัด'
    await page.fill('#lookup-query-input', 'กันยานัด');
    await page.waitForSelector('#lookup-local-wrap', { state: 'visible' });
    const localTxt = await page.textContent('#lookup-local-results');
    assert(localTxt.includes('กัญญาณัฏฐ์'), `Local lookup fuzzy match missing กัญญาณัฏฐ์: ${localTxt}`);

    // Resolve via Replace-All to 'นางสาวกัญญาณัฏฐ์ อ่อนศรี'
    await page.locator('#lookup-local-results .btn-primary').first().click();
    await page.waitForSelector('#speaker-lookup-modal', { state: 'hidden' });

    const afterReplaceFull = await page.evaluate(() => window.__mnPerfApi.getFullText());
    assert(!afterReplaceFull.includes('[รอชื่อ: มานพ กรมส่งเสริม]'), 'Pending speaker tag still remains after Replace-All!');
    assert(afterReplaceFull.includes('นางสาวกัญญาณัฏฐ์ อ่อนศรี  :  '), 'Replaced real speaker name missing in transcript!');

    // 4) Redesigned Settings Drawer structure & close button
    await page.click('#hamburger-btn');
    await page.waitForSelector('#hamburger-menu.open');
    assert(await page.isVisible('.settings-drawer-hdr'), 'Redesigned settings header not visible');
    assert(await page.isVisible('#open-speaker-lookup-btn'), 'Speaker lookup button missing in Settings drawer');
    await page.click('#menu-close-btn');
    await page.waitForSelector('#hamburger-menu:not(.open)');
  });

  await runCase('15. Zero uncaught page errors or console errors across entire suite', async () => {
    assert(pageErrors.length === 0, `Page errors occurred: ${pageErrors.join(' | ')}`);
    assert(consoleErrors.length === 0, `Console errors occurred: ${consoleErrors.join(' | ')}`);
  });

  await context.close();
} finally {
  await browser.close();
}

const passed = results.filter(r => r.ok).length;
const failed = results.filter(r => !r.ok).length;
console.log(`\nSUMMARY: ${passed}/${results.length} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
