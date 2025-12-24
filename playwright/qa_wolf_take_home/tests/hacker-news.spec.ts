import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

test("has title", async ({ page }) => {

  await page.goto("https://news.ycombinator.com/");

  // Expect a title "to contain" a substring.
  await expect(page).toHaveTitle(/Hacker News/);
});

test.describe("Hacker News : Accessibility", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("https://news.ycombinator.com/", { timeout: 60000});
  });

  test ('Check keyboard navigation', async ({ page, browserName }) =>{
    await page.keyboard.press('Tab'); // Keyboard navigation

//cross browser check for active element
    const activeElementInfo = await page.evaluate(() =>{
        const el = document.activeElement as HTMLElement | null;
        return {
            tagName: el?.tagName,
            href: (el as HTMLAnchorElement | null)?.href
        };
    });

   expect(activeElementInfo.tagName).not.toBe('');

    await page.keyboard.press('Enter');

    await expect(page).toHaveURL(/ycombinator|algolia/);

  });

  test ('Checking Skip content link', async ({page}) => {

    test.fail(true, 'Hacker News currently lacks a skip-to-content link for accessibility.');
    const skipLink = page.locator('a:has-text("skip to content")');

    //passed expected failure
    await expect(skipLink).toBeVisible({ timeout: 2000});
  });

  test ('Checking that all links have clear purpose', async ({page}) =>{
    const linkTexts = await page.$$eval('a', els => els.map(e => e.textContent?.toLowerCase()
||''));
expect (linkTexts).not.toContain('click here');
expect(linkTexts).not.toContain('learn more');
  });

  test ('Checking that Layout works at zoom 200%', async ({page}) =>{
    await page.evaluate(() => {
        document.body.style.zoom='200%';
    });
    // Horizontal scroll
    const hasHorizontalScroll = await page.evaluate(() => {
    return document.documentElement.scrollWidth
     > 
document.documentElement.clientWidth; });

test.fail(hasHorizontalScroll, 'Hacker Neww layout does not reflow at 200% zoom, causing horizontal scrolling.');
expect(hasHorizontalScroll).toBe(false);

    const bodyHandle = await page.$('body');
    const boundingBox = await bodyHandle!.boundingBox();

    //Checking viewport setting
    expect(boundingBox!.width).toBeLessThan(page.viewportSize()!.width + 50);
    
    //visual regression Check 
    await expect(page).toHaveScreenshot('homepage-zoomed-200.png', {
        timeout: 15000,
        maxDiffPixelRatio: 0.2,
        animations: 'disabled',
    });
  });

  test ('Cheking mobile viewport', async ({page}) => {
    await page.setViewportSize({width: 375, height: 812});

    //Assert visible element
    await expect(page.locator('.pagetop').first()).toBeVisible();
    await expect(page.locator('.athing').first()).toBeVisible();
  });

  test('checking score on refresh', async ({page}) =>{
    const getFirstScore=async () => {

        //get score from the first story's subtext
        const scoreText = await page.locator('.score').first().innerText();
        return parseInt(scoreText.replace('point', ''));
    };

    const score1 = await getFirstScore();
    await page.reload({waitUntil: 'networkidle'});
    const score2 = await getFirstScore();

    expect(score2).toBeGreaterThanOrEqual(score1);
  });

  test ('check for score >= 0', async ({page}) =>{

    const allScores = await page.$$eval('.score', els => 
        els.map(e => parseInt (e.textContent!.replace('points', '')))
    );
    for (const score of allScores){
        expect(score, `Found negative score: ${score}`).toBeGreaterThanOrEqual(0);
    }
  });


  // The site should be readable by everyone.
  test("Homepage pass WCAG accessibility standars", async ({
    page,
  }, testInfo) => {
    // exclude 'iframe', then focus on the core content
    const accessibilityScanResults = await new AxeBuilder({ page })
      .exclude("iframe")
      .withTags(["wcag2a", "wcag2aa"])
      //skip known failures
      .disableRules(["color-contrast", "image-alt", "label", "link-name"])
      .analyze();

    //get IDs  and impact levels
    const violationIds = accessibilityScanResults.violations.map(
      (v) => `${v.id} (${v.impact})`
    );
    // chek output, if violations > 0
    if (violationIds.length > 0) {
      await testInfo.attach("accessibility-sacn-results", {
        body: JSON.stringify(accessibilityScanResults.violations, null, 2),
        contentType: "application/json",
      });
    }

    expect(violationIds, "Found accessibility violations!").toEqual([]);
  });


test("validate that articles are correctly sorted by date", async ({
  page,
}) => {
  // Access the newest page
  await page.goto("https://news.ycombinator.com/newest", {
    waitUntil: "networkidle",
  });

  let allTimestamps: string[] = [];

  // 100 articles
  while (allTimestamps.length < 100) {
    // wait for elements to present
    await page.waitForSelector(".age");

    // get the title
    const pageTimestamps = await page.$$eval(".age", (elements) =>
      elements.map((el) => el.getAttribute("title") || "")
    );
    allTimestamps.push(...pageTimestamps);

    //filter duplicates
    for (const time of pageTimestamps) {
      if (!allTimestamps.includes(time)) {
        allTimestamps.push(time);
      }
    }

    //click more when it is needed"
    if (allTimestamps.length < 100) {
      const moreButton = await page.$(".morelink");
      if (moreButton) {
        await moreButton.click();
        await page.waitForLoadState("networkidle");
      } else {
        break; //when condition meet
      }
    }
  }
  // get 100 exactly
  const finalArticles = allTimestamps.slice(0, 100);

  //Validation (newest to oldest)
  for (let t = 0; t < finalArticles.length - 1; t++) {
    // split to take only what is needed
    const currentString = finalArticles[t].split(" ")[0];
    const nextString = finalArticles[t + 1].split(" ")[0];

    const current = new Date(currentString).getTime();
    const next = new Date(nextString).getTime();

    if (isNaN(current) || isNaN(next)) {
      throw new Error(`Failed to parse dates at index ${t}.
            Original strings: "${finalArticles[t]}", "${
        finalArticles[t + 1]
      }"`);
    }

    expect(
      current,
      `Article at index ${t}: ${finalArticles[t]} should be 
        newer or equal to ${finalArticles[t + 1]}`
    ).toBeGreaterThanOrEqual(next);
  }
  console.log(`Successfully validated ${finalArticles.length} articles.`);
});

test("Check pagination", async ({ page }) => {
  await page.goto("https://news.ycombinator.com/");

  //check sequence

  const ranks = await page.locator(".rank").allInnerTexts();
  const cleanRanks = ranks.map((r) => parseInt(r.replace(".", "")));
  cleanRanks.forEach((rank, i) => expect(rank).toBe(i + 1));

  //check pagination

  const moreButton = page.locator(".morelink");
  await moreButton.click();
  await expect(page.locator(".rank").first()).toContainText("31.");
});
});
