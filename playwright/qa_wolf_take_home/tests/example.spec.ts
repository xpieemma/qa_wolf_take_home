import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

// --- CONFIGURATION ---
const BASE_URL = "https://news.ycombinator.com";
const TARGET_COUNT = 100;

//Run independent tests in parallel to save time
test.describe.configure({ mode: 'parallel' });

test.describe("Hacker News - ", () => {
  
  test.beforeEach(async ({ page }) => {
    
    await page.goto(BASE_URL, { waitUntil: "domcontentloaded" });
  });

  /* =====================================================
     1. ACCESSIBILITY & CONTENT QUALITY
  ===================================================== */
  
  test("Accessibility: Skip Link, Link Quality, Keyboard Nav", async ({ page }) => {
    // A. Skip Link Check
    const skipLink = page.getByRole("link", { name: /skip/i });
    if (await skipLink.count() === 0) {
      test.fail(true, "Known Issue: Hacker News currently lacks a skip-to-content link for accessibility");
    }
    await expect(skipLink).toBeVisible();

    // B. Link Text Quality - 
    const linkTexts = await page.locator("a").allInnerTexts();
    const badLabels = ["click here", "learn more"];
    const violations = linkTexts.filter(text => badLabels.includes(text.trim().toLowerCase()));
    expect.soft(violations, "Found vague link text (SEO/A11y violation)").toEqual([]);

    // C. Keyboard Navigation - 
    await page.keyboard.press("Tab");
    const activeElementInfo = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      return {
        tagName: el?.tagName,
        href: (el as HTMLAnchorElement | null)?.href
      };
    });
    expect(activeElementInfo.tagName, "Tab key did not focus an element").not.toBe('');
    
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/ycombinator|algolia/);
  });

  test("Accessibility: WCAG Scan", async ({ page }, testInfo) => {
    const results = await new AxeBuilder({ page })
      .exclude("iframe")
      .withTags(["wcag2a", "wcag2aa"])
      .disableRules(["color-contrast", "image-alt", "label", "link-name"])
      .analyze();

    if (results.violations.length > 0) {
      await testInfo.attach("axe-violations", {
        body: JSON.stringify(results.violations, null, 2),
        contentType: "application/json",
      });
    }
    expect.soft(results.violations).toEqual([]);
  });

  /* =====================================================
     2. VISUAL & LAYOUT RESILIENCE
  ===================================================== */

  test("Layout: 200% Zoom & Visual Regression", async ({ page }) => {
    await page.addStyleTag({ content: "body { zoom: 2; }" });
    
    
    const hasHorizontalScroll = await page.evaluate(() => 
      document.documentElement.scrollWidth > document.documentElement.clientWidth
    );
    
    test.fail(hasHorizontalScroll, 'Hacker News layout does not reflow at 200% zoom, causing horizontal scrolling');
    expect(hasHorizontalScroll, "Horizontal scrollbar appeared at 200%").toBe(false);

    await expect(page).toHaveScreenshot('homepage-zoom-200.png', { 
      maxDiffPixels: 100,
      timeout: 15000,
      animations: 'disabled'
    });
  });

  test("Layout: Mobile Viewport (iPhone X)", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await expect(page.locator(".pagetop").first()).toBeVisible();
    await expect(page.locator(".athing").first()).toBeVisible();
  });

  /* 
     3. DATA LOGIC & INTEGRITY
 */

  test("Data: Score Integrity & Refresh Persistence", async ({ page }) => {
    // Get all scores in single query, then validate in memory
    const scoreTexts = await page.locator(".score").allInnerTexts();
    const scores = scoreTexts.map(s => parseInt(s.replace(/\D/g, "")));
    
    for (const score of scores) {
      expect(score, `Found negative score: ${score}`).toBeGreaterThanOrEqual(0);
    }

    if (scores.length > 0) {
      const firstScoreBefore = scores[0];
      
      
      await page.reload({ waitUntil: "domcontentloaded" });
      
      const firstScoreAfterText = await page.locator(".score").first().innerText();
      const firstScoreAfter = parseInt(firstScoreAfterText.replace(/\D/g, ""));
      
      expect(firstScoreAfter, "Score decreased after refresh").toBeGreaterThanOrEqual(firstScoreBefore);
    }
  });

  test("Deep Audit: Strict Sorting on /newest (100 items)", async ({ page }) => {
    await page.goto(`${BASE_URL}/newest`, { waitUntil: "domcontentloaded" });
    
    const collected: { rank: number; timestamp: string; timestampMs: number }[] = [];

  
    while (collected.length < TARGET_COUNT) {
      await expect(page.locator(".athing").first()).toBeVisible();
      
     
      const pageData = await page.evaluate(() => {
        return Array.from(document.querySelectorAll(".athing")).map(row => {
          const rank = parseInt(row.querySelector(".rank")?.textContent?.replace(".", "") || "0");
          const ts = row.nextElementSibling?.querySelector(".age")?.getAttribute("title") || "";
          
          const dateString = ts.split(" ")[0];
          return { rank, timestamp: ts, timestampMs: dateString ? Date.parse(dateString) : 0 };
        });
      });

      
      for (const item of pageData) {
        if (!collected.find(a => a.rank === item.rank)) {
          collected.push(item);
        }
      }

      if (collected.length >= TARGET_COUNT) break;

     // #3: Use role locator 
      const more = page.getByRole("link", { name: /^More/i });
      if (await more.count() === 0) break;
      
      await more.click();

      //  wait with regex for EXACT next rank
      const nextRank = collected[collected.length - 1].rank + 1;
      await expect(page.locator(".rank").filter({ hasText: new RegExp(`^${nextRank}\\.$`) }))
        .toBeVisible({ timeout: 15000 });
    }

    // --- VERIFICATION ---
    const final = collected.slice(0, TARGET_COUNT);
    
    for (let i = 0; i < final.length - 1; i++) {
      // 1. Rank continuity
      expect.soft(final[i].rank, `Rank gap at index ${i}`).toBe(i + 1);
      
      // 2. Timestamp validation with clear error
      if (isNaN(final[i].timestampMs) || isNaN(final[i+1].timestampMs)) {
        throw new Error(
          `Failed to parse dates at index ${i}. ` +
          `Original strings: "${final[i].timestamp}", "${final[i+1].timestamp}"`
        );
      }
      
      // 3. Chronological ordering (newest → oldest)
      expect.soft(
        final[i].timestampMs, 
        `Article at index ${i}: ${final[i].timestamp} should be newer or equal to ${final[i+1].timestamp}`
      ).toBeGreaterThanOrEqual(final[i+1].timestampMs);
    }
    
    console.log(`Successfully validated ${final.length} articles.`);
  });

  test("Pagination: Rank Sequence Validation", async ({ page }) => {
    //  Get all ranks in one query, validate in memory
    const ranks = await page.locator(".rank").allInnerTexts();
    const cleanRanks = ranks.map((r) => parseInt(r.replace(".", "")));
    cleanRanks.forEach((rank, i) => expect(rank, `Rank mismatch at position ${i}`).toBe(i + 1));

    const moreButton = page.locator(".morelink");
    await moreButton.click();
    await expect(page.locator(".rank").first()).toContainText("31.");
  });
});