/* Migros Watch & Save · Independent student demo
 * 10 demo products. Videos short.mp4 / long.mp4 next to index.html.
 * QR coupons are mock vouchers, not Migros-issued or redeemable.
 */
(() => {
  "use strict";
  const products = window.WATCHSAVE_PRODUCTS;
  const productByCode = new Map(products.map((p) => [p.code, p]));
  const productById = new Map(products.map((p) => [p.id, p]));
  const basket = new Map();
  const $ = (id) => document.getElementById(id);
  const money = (c) => `CHF ${(c / 100).toFixed(2)}`;
  const cents = (n) => Math.round(n * 100);
  const config = {
    short: { file: "short.mp4", seconds: 15, rate: 0.005, cap: 500 },
    long: { file: "long.mp4", seconds: 30, rate: 0.01, cap: 1000 },
  };
  let page = "shopping",
    selectedLength = null,
    rewardChoice = "skip";
  let unlocked = false,
    scanner = null,
    scanning = false,
    lastScan = 0;
  let playbackMode = null,
    fallbackTimer = null,
    fallbackStart = 0;
  let soundEnabled = true; // Play MP4 with audio by default; the shopper can mute it.
  let toastTimer;
  const presenter =
    new URLSearchParams(location.search).get("presenter") === "1";

  // This prototype simulates Cumulus-linked savings in this browser only.
  // No real Cumulus API, customer profile or payment is accessed.
  const balanceStorageKey = "watchsave-demo-cumulus-v1";
  let demoAccount = "DEMO-001";
  let redeemedCents = 0;
  let paymentCompleted = false;
  let demoAccounts = {};

  try {
    const saved = JSON.parse(localStorage.getItem(balanceStorageKey) || "{}");
    if (saved && typeof saved === "object" && !Array.isArray(saved))
      demoAccounts = saved;
  } catch (_) {
    /* If storage is blocked, this remains a session-only simulation. */
  }

  function saveDemoAccounts() {
    try {
      localStorage.setItem(balanceStorageKey, JSON.stringify(demoAccounts));
    } catch (_) {
      toast("Browser storage unavailable: balances will not persist.");
    }
  }

  function demoCredits() {
    const credits = Array.isArray(demoAccounts[demoAccount])
      ? demoAccounts[demoAccount]
      : [];
    const now = Date.now();
    const valid = credits.filter(
      (c) =>
        Number.isInteger(c.cents) &&
        c.cents > 0 &&
        typeof c.expires === "string" &&
        new Date(c.expires).getTime() > now
    );
    if (valid.length !== credits.length) {
      demoAccounts[demoAccount] = valid;
      saveDemoAccounts();
    }
    return valid;
  }

  function balanceCents() {
    return demoCredits().reduce((sum, c) => sum + c.cents, 0);
  }
  function expiryText() {
    const credits = demoCredits();
    if (!credits.length)
      return "Each reward expires one year after it is earned.";
    const next = credits
      .map((c) => new Date(c.expires))
      .sort((a, b) => a - b)[0];
    return `Next expiry: ${next.toLocaleDateString("en-GB")}`;
  }

  function refreshBalance() {
    $("cumulusBalance").textContent = money(balanceCents());
    $("cumulusExpiry").textContent = expiryText();
  }

  function creditAccount(amount) {
    if (amount <= 0) return;
    const expires = new Date();
    expires.setFullYear(expires.getFullYear() + 1);
    (demoAccounts[demoAccount] ||= []).push({
      cents: amount,
      expires: expires.toISOString(),
    });
    saveDemoAccounts();
  }

  function spendAccount(amount) {
    let left = amount;
    const credits = demoCredits().sort(
      (a, b) => new Date(a.expires) - new Date(b.expires)
    );
    for (const credit of credits) {
      const taken = Math.min(credit.cents, left);
      credit.cents -= taken;
      left -= taken;
      if (left === 0) break;
    }
    demoAccounts[demoAccount] = credits.filter((c) => c.cents > 0);
    saveDemoAccounts();
  }

  function toast(message) {
    const t = $("toast");
    t.textContent = message;
    t.classList.remove("hidden");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.add("hidden"), 3600);
  }
  function itemCount() {
    return Array.from(basket.values()).reduce((a, n) => a + n, 0);
  }
  function subtotalCents() {
    let total = 0;
    for (const [id, qty] of basket)
      total += cents(productById.get(id).price) * qty;
    return total;
  }
  function savingsFor(length) {
    const opt = config[length];
    return Math.min(opt.cap, Math.round(subtotalCents() * opt.rate));
  }
  function rewardCents() {
    return selectedLength ? savingsFor(selectedLength) : 0;
  }
  function currentTotalCents() {
    const afterAd = Math.max(
      0,
      subtotalCents() - (rewardChoice === "now" ? rewardCents() : 0)
    );
    return Math.max(0, afterAd - redeemedCents);
  }

  function go(next) {
    if (page === "video" && next !== "video") stopPlayback();
    document
      .querySelectorAll("section.screen")
      .forEach((el) => el.classList.add("hidden"));
    $("page-" + next).classList.remove("hidden");
    page = next;
    const stages = {
      shopping: ["01 / 05 · Shopping", 20],
      offer: ["02 / 05 · Your choice", 40],
      duration: ["03 / 05 · Video length", 60],
      video: ["03 / 05 · Advertisement", 60],
      reward: ["04 / 05 · Your reward", 80],
      summary: ["05 / 05 · Checkout", 100],
      paid: ["05 / 05 · Complete", 100],
    };
    $("stepLabel").textContent = stages[next][0];
    $("stepFill").style.width = stages[next][1] + "%";
    if (next === "offer") renderReview("reviewOffer");
    if (next === "duration") renderDuration();
    if (next === "reward") renderReward();
    if (next === "summary") renderSummary();
    if (next === "video") initVideoPage();
    if (next === "paid") renderPaid();
    window.scrollTo({ top: 0, behavior: "instant" });
  }

  // Product list; SVG-style category backgrounds work without outside images.
  function drawCatalog() {
    $("productGrid").innerHTML = products
      .map(
        (p) => `
      <button type="button" class="product-tile" data-product="${
        p.id
      }" aria-label="Add ${p.name}">
        <span class="product-art" style="background:${p.tint}"><span>${
          p.emoji
        }</span></span>
        <span class="product-tile-name">${
          p.name
        }</span><span class="product-tile-detail">${p.detail}</span>
        <span class="product-tile-bottom"><strong class="product-price">${money(
          cents(p.price)
        )}</strong><span class="tile-plus">+</span></span>
        <span class="product-qty-badge hidden" data-qty-for="${p.id}">0</span>
      </button>`
      )
      .join("");
    $("productGrid").addEventListener("click", (event) => {
      const tile = event.target.closest("[data-product]");
      if (tile) addProduct(tile.dataset.product);
    });
  }
  function addProduct(id) {
    const p = productById.get(id);
    if (!p) return;
    basket.set(id, (basket.get(id) || 0) + 1);
    renderBasket();
    toast(`${p.name} added · ${money(cents(p.price))}`);
  }
  function adjustQuantity(id, delta) {
    const count = (basket.get(id) || 0) + delta;
    if (count <= 0) basket.delete(id);
    else basket.set(id, count);
    renderBasket();
  }
  function renderBasket() {
    const count = itemCount();
    $("basketCount").textContent = count;
    $("basketSubtotal").textContent = money(subtotalCents());
    $("checkoutButton").disabled = count === 0;
    $("basketItems").innerHTML = count
      ? Array.from(basket)
          .map(([id, qty]) => {
            const p = productById.get(id);
            return `<div class="basket-item">
        <span class="basket-item-art" style="background:${p.tint}">${
              p.emoji
            }</span>
        <div class="basket-item-main"><div class="basket-item-name">${
          p.name
        }</div><div class="basket-item-detail">${p.detail}</div></div>
        <div class="basket-item-end"><strong>${money(
          cents(p.price) * qty
        )}</strong><div class="qty-controls">
          <button type="button" data-change="-1" data-id="${id}" aria-label="Remove one ${
              p.name
            }">−</button><span>${qty}</span>
          <button type="button" data-change="1" data-id="${id}" aria-label="Add one ${
              p.name
            }">+</button>
        </div></div></div>`;
          })
          .join("")
      : `<div class="empty-cart"><div class="empty-icon">🛍️</div><strong>Your basket is empty</strong><span>Scan or select a product to begin.</span></div>`;
    for (const p of products) {
      const badge = document.querySelector(`[data-qty-for="${p.id}"]`);
      const qty = basket.get(p.id) || 0;
      badge.textContent = qty;
      badge.classList.toggle("hidden", qty === 0);
    }
  }
  $("basketItems").addEventListener("click", (event) => {
    const button = event.target.closest("[data-change]");
    if (button)
      adjustQuantity(button.dataset.id, Number(button.dataset.change));
  });

  function addByBarcode(code) {
    const clean = String(code).replace(/\D/g, "");
    if (!window.WatchBarcodes.valid(clean)) {
      toast("Not a valid 13-digit EAN barcode. Use the demo barcode sheet.");
      return false;
    }
    const p = productByCode.get(clean);
    if (!p) {
      toast("Barcode not found in the 10 demo products.");
      return false;
    }
    addProduct(p.id);
    $("barcodeInput").value = "";
    return true;
  }
  $("barcodeForm").addEventListener("submit", (event) => {
    event.preventDefault();
    addByBarcode($("barcodeInput").value);
  });
  // HID / Bluetooth barcode readers typically type into a focused field and send Enter.

  // Camera uses html5-qrcode, loaded only if user chooses to scan; iOS Safari compatible.
  let cameraLibraryPromise;
  function loadCameraLibrary() {
    if (window.Html5Qrcode) return Promise.resolve();
    if (!cameraLibraryPromise)
      cameraLibraryPromise = new Promise((resolve, reject) => {
        const script = document.createElement("script");
        script.src =
          "https://cdn.jsdelivr.net/npm/html5-qrcode@2.3.8/html5-qrcode.min.js";
        script.onload = () =>
          window.Html5Qrcode
            ? resolve()
            : reject(new Error("Scanner not available"));
        script.onerror = () =>
          reject(
            new Error(
              "Could not load camera scanning library (internet required)"
            )
          );
        document.head.appendChild(script);
      }).catch((error) => {
        cameraLibraryPromise = null;
        throw error;
      });
    return cameraLibraryPromise;
  }
  async function stopScanner() {
    if (scanner) {
      try {
        if (scanning) await scanner.stop();
      } catch (error) {
        console.warn("Stop camera:", error);
      }
      try {
        scanner.clear();
      } catch (_) {}
    }
    scanner = null;
    scanning = false;
    $("cameraPanel").classList.add("hidden");
    $("reader").innerHTML = "";
  }
  $("openCamera").addEventListener("click", async () => {
    if (scanning) return;
    $("cameraPanel").classList.remove("hidden");
    $("cameraStatus").textContent = "Preparing the camera…";
    if (!window.isSecureContext) {
      $("cameraStatus").textContent =
        "On iPad, open the site over HTTPS for camera access. You can still select or enter products.";
      return;
    }
    try {
      await loadCameraLibrary();
      scanner = new Html5Qrcode("reader", {
        formatsToSupport: [Html5QrcodeSupportedFormats.EAN_13],
        verbose: false,
      });
      await scanner.start(
        { facingMode: { exact: "user" } },
        {
          fps: 12,
          qrbox: (w, h) => ({
            width: Math.min(310, Math.max(120, w - 40)),
            height: Math.min(145, Math.max(90, h - 28)),
          }),
        },
        (decoded) => {
          const now = Date.now();
          if (now - lastScan < 1700) return;
          lastScan = now;
          if (addByBarcode(decoded)) {
            $("cameraStatus").textContent =
              "Product added. Hold another barcode up to scan again.";
          }
        },
        () => {}
      );
      scanning = true;
      $("cameraStatus").textContent =
        "Hold a demo EAN-13 barcode inside the highlighted frame.";
    } catch (error) {
      $("cameraStatus").textContent = `Camera unavailable: ${
        error.message || error
      }. Use manual entry or product buttons instead.`;
      try {
        if (scanner) scanner.clear();
      } catch (_) {}
      scanner = null;
    }
  });
  $("closeCamera").addEventListener("click", stopScanner);

  // Offer, length selection and video completion.
  function renderReview(target) {
    const rows = Array.from(basket, ([id, qty]) => ({
      p: productById.get(id),
      qty,
    }));
    $(
      target
    ).innerHTML = `<span class="eyebrow">SHOPPING OVERVIEW</span><h2>Your basket</h2>
      ${rows
        .map(
          ({ p, qty }) =>
            `<div class="review-item"><span>${qty}× ${
              p.name
            }</span><strong>${money(cents(p.price) * qty)}</strong></div>`
        )
        .join("")}
      <div class="review-total"><span>Subtotal</span><strong>${money(
        subtotalCents()
      )}</strong></div>
      <div class="review-note">✦ Your reward is calculated on your basket subtotal. Maximum caps apply.</div>`;
  }
  function renderDuration() {
    $("previewShortNow").textContent = money(savingsFor("short"));
    $("previewShortFuture").textContent = money(2 * savingsFor("short"));
    $("previewLongNow").textContent = money(savingsFor("long"));
    $("previewLongFuture").textContent = money(2 * savingsFor("long"));
  }
  function renderReward() {
    $("rewardNowAmount").textContent = money(rewardCents());
    $("rewardCouponAmount").textContent = money(rewardCents() * 2);
  }
  function stopPlayback() {
    clearInterval(fallbackTimer);
    fallbackTimer = null;
    const video = $("adVideo");
    video.pause();
    playbackMode = null;
  }
  function setVideoProgress(elapsed, total) {
    const clamp = Math.min(Math.max(elapsed, 0), total);
    const clock = (v) =>
      `${String(Math.floor(v / 60)).padStart(2, "0")}:${String(
        Math.floor(v % 60)
      ).padStart(2, "0")}`;
    $("videoProgressBar").style.width =
      ((clamp / total) * 100).toFixed(2) + "%";
    $("videoProgressText").textContent = `${clock(clamp)} / ${clock(total)}`;
  }
  function updateSoundButton() {
    const video = $("adVideo");
    // iPad Safari supports muting, but its volume may be controlled by device buttons.
    video.muted = !soundEnabled;
    video.defaultMuted = !soundEnabled;
    const button = $("toggleSound");
    button.textContent = soundEnabled ? "🔊 Sound on" : "🔇 Sound off";
    button.setAttribute("aria-pressed", String(soundEnabled));
    button.setAttribute(
      "aria-label",
      soundEnabled ? "Mute advertisement sound" : "Turn on advertisement sound"
    );
  }
  function initVideoPage() {
    unlocked = false;
    const opt = config[selectedLength];
    $("videoTitle").textContent = `Your ${opt.seconds}-second ad is ready.`;
    $("videoRewardText").textContent = `Reward: ${money(
      savingsFor(selectedLength)
    )} today`;
    $("videoStartOverlay").classList.remove("hidden");
    $("fallbackVideo").classList.add("hidden");
    $("simulateVideo").classList.add("hidden");
    $("missingVideo").classList.add("hidden");
    $("presenterFinish").classList.toggle("hidden", !presenter);
    $("missingFilename").textContent = opt.file;
    $(
      "videoOverlayMessage"
    ).textContent = `Tap to start your ${opt.seconds}-second video.`;
    const video = $("adVideo");
    video.pause();
    video.removeAttribute("src");
    video.src = opt.file;
    updateSoundButton();
    video.controls = false;
    video.load();
    setVideoProgress(0, opt.seconds);
    renderReview("reviewVideo");
  }
  function videoError() {
    if (page !== "video" || unlocked) return;
    $("missingVideo").classList.remove("hidden");
    $("simulateVideo").classList.remove("hidden");
    $("videoOverlayMessage").textContent =
      "MP4 unavailable. You can use the timed demonstration instead.";
  }
  $("adVideo").addEventListener("error", videoError);
  $("adVideo").addEventListener("timeupdate", () => {
    if (page === "video" && playbackMode === "file")
      setVideoProgress(
        $("adVideo").currentTime,
        config[selectedLength].seconds
      );
  });
  $("adVideo").addEventListener("ended", () => {
    if (page === "video" && playbackMode === "file") completeVideo();
  });
  async function playVideo() {
    if (page !== "video" || playbackMode) return;
    const video = $("adVideo");
    try {
      video.currentTime = 0;
      await video.play();
      playbackMode = "file";
      $("videoStartOverlay").classList.add("hidden");
    } catch (error) {
      videoError();
      toast("Video could not start. Check the MP4 files or use timed demo.");
    }
  }
  function simulateVideo() {
    if (page !== "video" || playbackMode) return;
    $("adVideo").pause();
    $("videoStartOverlay").classList.add("hidden");
    $("fallbackVideo").classList.remove("hidden");
    $("simulateVideo").classList.add("hidden");
    $("missingVideo").classList.add("hidden");
    playbackMode = "fallback";
    fallbackStart = performance.now();
    const total = config[selectedLength].seconds;
    fallbackTimer = setInterval(() => {
      const elapsed = (performance.now() - fallbackStart) / 1000;
      setVideoProgress(elapsed, total);
      if (elapsed >= total) completeVideo();
    }, 120);
  }
  function completeVideo() {
    if (page !== "video" || !playbackMode) return;
    unlocked = true;
    stopPlayback();
    go("reward");
  }
  function skipOffer() {
    rewardChoice = "skip";
    unlocked = false;
    selectedLength = null;
    redeemedCents = 0;
    go("summary");
  }

  function chooseReward(choice) {
    if (!unlocked || page !== "reward") return;
    rewardChoice = choice;
    redeemedCents = 0;
    go("summary");
  }

  function renderSummary() {
    const balance = balanceCents();
    const beforeCredits = Math.max(
      0,
      subtotalCents() - (rewardChoice === "now" ? rewardCents() : 0)
    );
    redeemedCents = Math.min(redeemedCents, balance, beforeCredits);
    $("summarySubtotal").textContent = money(subtotalCents());
    $("summaryTotal").textContent = money(currentTotalCents());
    $("payAmount").textContent = money(currentTotalCents());
    $("summaryLines").innerHTML = Array.from(basket, ([id, qty]) => {
      const product = productById.get(id);
      return `<div class="summary-line"><span>${
        product.name
      } <span class="qty-label">× ${qty}</span></span><strong>${money(
        cents(product.price) * qty
      )}</strong></div>`;
    }).join("");
    $("summarySavingsRow").classList.toggle("hidden", rewardChoice !== "now");
    $("summarySavings").textContent = `− ${money(rewardCents())}`;
    $("summaryCreditRow").classList.toggle("hidden", redeemedCents === 0);
    $("summaryCreditAmount").textContent = `− ${money(redeemedCents)}`;
    $("redeemBalance").disabled = balance === 0 || beforeCredits === 0;
    $("redeemBalance").textContent =
      redeemedCents > 0 ? "Remove saved credit" : "Use saved balance";
    $("summaryCumulusBalance").textContent = money(balance);
    $("summaryCumulusId").textContent = demoAccount;
    $("summaryCumulusExpiry").textContent = expiryText();

    const message = $("summaryChoice");
    if (rewardChoice === "now") {
      $("summaryIntro").textContent =
        "Your Watch & Save discount is applied to today's purchase.";
      message.innerHTML = `<div class="choice-feedback"><strong>✓ Instant discount</strong>You saved ${money(
        rewardCents()
      )} today.</div>`;
    } else if (rewardChoice === "save") {
      $("summaryIntro").textContent =
        "Your double reward will be added to your demo Cumulus balance after payment.";
      message.innerHTML = `<div class="choice-feedback coupon-feedback"><strong>✓ ${money(
        rewardCents() * 2
      )} to demo Cumulus</strong>Earned after payment · valid for one year · spend on any later demo purchase.</div>`;
    } else {
      $("summaryIntro").textContent =
        "You skipped the ad. You can still use previously saved demo Cumulus credit.";
      message.innerHTML = "";
    }
  }

  function renderPaid() {
    $("paidTotal").textContent = money(currentTotalCents());
    $("paidDescription").textContent =
      rewardChoice === "save"
        ? `${money(
            rewardCents() * 2
          )} added to ${demoAccount}'s demo Cumulus balance. Valid for one year.`
        : redeemedCents > 0
        ? `You used ${money(
            redeemedCents
          )} from ${demoAccount}'s saved balance.`
        : "Your fictional payment has been completed.";
    $("paidBalance").textContent = `Remaining demo Cumulus balance: ${money(
      balanceCents()
    )}`;
  }

  function completePayment() {
    if (paymentCompleted) return;
    paymentCompleted = true;
    spendAccount(redeemedCents);
    if (rewardChoice === "save" && unlocked) creditAccount(rewardCents() * 2);
    go("paid");
    refreshBalance();
  }

  function reset() {
    stopPlayback();
    stopScanner();
    basket.clear();
    selectedLength = null;
    rewardChoice = "skip";
    unlocked = false;
    redeemedCents = 0;
    paymentCompleted = false;
    soundEnabled = true;
    renderBasket();
    refreshBalance();
    go("shopping");
    toast("New checkout ready. Demo Cumulus balance retained.");
  }

  // Navigation and interactions.
  $("checkoutButton").addEventListener("click", () => {
    if (itemCount()) {
      stopScanner();
      go("offer");
    }
  });
  $("startOverTop").addEventListener("click", reset);
  $("offerBack").addEventListener("click", () => go("shopping"));
  $("offerYes").addEventListener("click", () => go("duration"));
  $("offerNo").addEventListener("click", skipOffer);
  $("durationBack").addEventListener("click", () => go("offer"));
  $("durationSkip").addEventListener("click", skipOffer);
  document.querySelectorAll("[data-length]").forEach((button) =>
    button.addEventListener("click", () => {
      selectedLength = button.dataset.length;
      rewardChoice = "skip";
      go("video");
    })
  );
  $("playVideo").addEventListener("click", playVideo);
  $("toggleSound").addEventListener("click", () => {
    soundEnabled = !soundEnabled;
    updateSoundButton();
  });
  $("simulateVideo").addEventListener("click", simulateVideo);
  $("presenterFinish").addEventListener("click", () => {
    playbackMode = "presenter";
    completeVideo();
  });
  $("skipVideo").addEventListener("click", skipOffer);
  $("rewardNow").addEventListener("click", () => chooseReward("now"));
  $("rewardCoupon").addEventListener("click", () => chooseReward("save"));
  $("payButton").addEventListener("click", completePayment);
  $("redeemBalance").addEventListener("click", () => {
    redeemedCents =
      redeemedCents > 0
        ? 0
        : Math.min(
            balanceCents(),
            Math.max(
              0,
              subtotalCents() - (rewardChoice === "now" ? rewardCents() : 0)
            )
          );
    renderSummary();
  });
  $("demoAccount").addEventListener("change", (event) => {
    const next = String(event.target.value).trim().toUpperCase();
    // Only fictional IDs; avoid entering real personal Cumulus card numbers.
    if (!/^DEMO-[A-Z0-9-]{1,20}$/.test(next)) {
      event.target.value = demoAccount;
      toast("Use a fictional ID such as DEMO-001 (not a real card number).");
      return;
    }
    demoAccount = next;
    refreshBalance();
  });
  $("summaryReset").addEventListener("click", reset);
  $("paidReset").addEventListener("click", reset);
  drawCatalog();
  renderBasket();
  refreshBalance();
  go("shopping");
})();
