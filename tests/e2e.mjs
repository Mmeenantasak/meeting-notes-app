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

  await runCase('12. Zero uncaught page errors or console errors across entire suite', async () => {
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
