class PlayGuide {
  constructor(storageKey) {
    this.storageKey = storageKey;
    this.focus = document.createElement("div");
    this.focus.className = "play-guide-focus";
    this.focus.setAttribute("aria-hidden", "true");
    this.arrow = document.createElement("div");
    this.arrow.className = "play-guide-arrow";
    this.arrow.setAttribute("aria-hidden", "true");
    this.card = document.createElement("aside");
    this.card.className = "play-guide-card";
    this.card.setAttribute("aria-label", "游玩提示");
    this.card.innerHTML = '<strong></strong><p aria-live="polite"></p><div class="play-guide-actions"><button type="button">跳过</button><button type="button">下一步</button></div>';
    this.heading = this.card.querySelector("strong");
    this.message = this.card.querySelector("p");
    this.actions = this.card.querySelector(".play-guide-actions");
    [this.skip, this.next] = this.actions.querySelectorAll("button");
    this.skip.addEventListener("click", () => this.finish());
    this.next.addEventListener("click", () => this.showNext(true));
    this.place = this.place.bind(this);
    window.addEventListener("resize", this.place);
    window.addEventListener("scroll", this.place, { passive: true, capture: true });
  }

  get seen() {
    try { return localStorage.getItem(this.storageKey) === "1"; }
    catch { return false; }
  }

  start(steps) {
    this.dismiss();
    this.steps = steps;
    this.index = -1;
    this.showNext();
  }

  showNext(focusButton = false) {
    do {
      this.index++;
      if (this.index >= this.steps.length) { this.finish(); return; }
    } while (!this.steps[this.index].target.getClientRects().length);
    const step = this.steps[this.index];
    this.show(step, true);
    const moreSteps = this.steps.slice(this.index + 1).some(item => item.target.getClientRects().length);
    this.next.textContent = moreSteps ? "下一步" : "完成";
    if (focusButton) this.next.focus({ preventScroll: true });
  }

  show({ target, title, text, image }, stepped = false) {
    this.target = target;
    this.heading.textContent = title;
    this.message.textContent = text;
    this.actions.hidden = !stepped;
    this.actions.style.display = stepped ? "" : "none";
    this.focus.replaceChildren();
    if (image) {
      const tool = document.createElement("img");
      tool.src = image;
      tool.alt = "";
      this.focus.append(tool);
    }
    if (!this.card.isConnected) document.body.append(this.focus, this.arrow, this.card);
    this.place();
  }

  place() {
    if (!this.target || !this.card.isConnected) return;
    const rect = this.target.getBoundingClientRect();
    const margin = 9;
    const { clientWidth: width, clientHeight: height } = document.documentElement;
    const { offsetWidth: cardW, offsetHeight: cardH } = this.card;
    const bound = (n, max) => Math.max(margin, Math.min(n, max - margin));
    const left = Math.max(2, rect.left - 4);
    const top = Math.max(2, rect.top - 4);
    const right = Math.min(width - 2, rect.right + 4);
    const bottom = Math.min(height - 2, rect.bottom + 4);
    if (right <= left || bottom <= top) return;
    const middleX = (left + right) / 2;
    const middleY = (top + bottom) / 2;
    const gap = 17;
    let x = bound(middleX - cardW / 2, width - cardW);
    let y = bound(middleY - cardH / 2, height - cardH);
    let endX = middleX;
    let endY = top;
    if (bottom + gap + cardH < height - margin) {
      y = bottom + gap;
      endY = bottom;
    } else if (top - gap - cardH >= margin) {
      y = top - gap - cardH;
    } else if (left - gap - cardW >= margin) {
      x = left - gap - cardW;
      endX = left;
      endY = middleY;
    } else if (right + gap + cardW <= width - margin) {
      x = right + gap;
      endX = right;
      endY = middleY;
    } else {
      y = bound(top - gap - cardH, height - cardH);
    }
    const fromX = Math.max(x + 8, Math.min(endX, x + cardW - 8));
    const fromY = Math.max(y, Math.min(endY, y + cardH));
    const arrowX = endX < x ? x : endX > x + cardW ? x + cardW : fromX;
    const dx = endX - arrowX;
    const dy = endY - fromY;
    Object.assign(this.focus.style, { left: left + "px", top: top + "px", width: right - left + "px", height: bottom - top + "px" });
    Object.assign(this.card.style, { left: x + "px", top: y + "px" });
    Object.assign(this.arrow.style, {left: arrowX + "px", top: fromY + "px",
      width: Math.hypot(dx, dy) + "px", transform: `rotate(${Math.atan2(dy, dx)}rad)`});
  }

  finish() {
    try { localStorage.setItem(this.storageKey, "1"); } catch {}
    this.dismiss();
  }

  dismiss() {
    this.target = null;
    this.focus.remove();
    this.arrow.remove();
    this.card.remove();
  }
}
