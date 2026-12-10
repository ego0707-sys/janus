    function siteNavHtml(active) {
      const catOn = active === "catalog" ? " is-on" : "";
      const shareOn = active === "share" ? " is-on" : "";
      const expandOn = active === "expand" ? " is-on" : "";
      const topicsOn = active === "topics" ? " is-on" : "";
      return `<nav class="site-nav" aria-label="栏目">
        <a href="#" data-nav-catalog class="${catOn.trim()}">线索目录</a>
        <a href="#share" data-nav-share class="${shareOn.trim()}">经验分享</a>
        <a href="#expand" data-nav-expand class="${expandOn.trim()}">线索扩线</a>
        <a href="#topics" data-nav-topics class="${topicsOn.trim()}">专题监测</a>
      </nav>`;
    }

    function sharePath() {
      const raw = decodeURIComponent((location.hash || "").replace(/^#/, ""));
      if (raw === "share" || raw.startsWith("share/")) {
        return raw.split("/").filter(Boolean);
      }
      return null;
    }

    function goShare(path) {
      const hash = "#" + String(path || "share");
      if (location.hash === hash) render();
      else location.hash = path || "share";
    }

    let shareCache = { posts: [], methods: [], loaded: false, error: "" };
    let shareDraftImages = [];
    let shareBusy = false;
    let shareSkillDownload = null;

    function resetShareImages() {
      shareDraftImages = [];
    }

    function shareStatusClass(status) {
      if (status === "published") return "status-done";
      if (status === "pending_confirm") return "status-wait";
      return "status-ask";
    }

    function shareThreadStatus(status) {
      if (status === "published") return "已形成方法";
      if (status === "pending_confirm") return "已整理，待确认";
      return "补充中";
    }

    function shareGateHtml() {
      return `
        <header class="mast">
          ${brandHtml()}
          <div class="mast-end">
            <div id="account-slot">${accountHtml()}</div>
          </div>
        </header>
        ${siteNavHtml("share")}
        <div class="share-page">
          <div class="gate">
            <h1 class="page-title">经验分享</h1>
            <p class="dek">登录后可以提交经验、与阿兰往来，并查阅已确认的方法。线索目录仍可不登录浏览。</p>
            <p style="margin-top:22px;"><button type="button" class="btn-primary" data-open-login>登录</button></p>
          </div>
        </div>`;
    }

    function shareChrome(title, extraClass) {
      document.title = (title ? title + " · " : "") + "红孩子";
      return `
        <header class="mast">
          ${brandHtml()}
          <div class="mast-end">
            <div id="account-slot">${accountHtml()}</div>
          </div>
        </header>
        ${siteNavHtml("share")}`;
    }

    function skillSourceLabel(skill) {
      if (skill && skill.sourceLabel) return String(skill.sourceLabel);
      const author = (skill && skill.authorName) || "同事";
      return "根据" + author + "的经验整理";
    }

    function skillListMeta(skill) {
      const parts = ["SKILL.md", skillSourceLabel(skill)];
      if (skill && skill.confirmedLabel) parts.push(skill.confirmedLabel);
      return parts.join(" · ");
    }

    function skillFileMeta(skill) {
      return [skillSourceLabel(skill), (skill && skill.confirmedLabel) || "", "可供团队中的不同 AI 加载"]
        .filter(Boolean)
        .join(" · ");
    }

    function skillDownloadFilename(skill) {
      if (skill && skill.downloadFilename) return String(skill.downloadFilename);
      const name = skill && skill.name ? String(skill.name).trim() : "";
      return (name || "SKILL") + ".md";
    }

    function shareListHtml(tab) {
      const onMine = tab !== "methods";
      const dek = onMine
        ? "把找到线索的过程写下来。阿兰会在这条记录下提问，并帮你整理成可以复用的方法。确认后，方法会出现在本页供同事查阅。"
        : "确认后的方法会保存为可复用的 Skill。点开即可查看完整的 SKILL.md 文件，也可供团队中的不同 AI 加载。";
      let body = `<div class="empty">正在读取</div>`;
      if (shareCache.error) body = `<div class="empty">${esc(shareCache.error)}</div>`;
      else if (shareCache.loaded && onMine) {
        const posts = shareCache.posts || [];
        body = posts.length ? `<div class="list">${posts.map((p) => `
          <div class="row" data-share-open="${esc(p.id)}" role="button" tabindex="0">
            <div>
              <div class="row-title">${esc(p.title)}</div>
              <div class="row-meta">${esc(p.submittedLabel || "")}</div>
            </div>
            <div class="status ${shareStatusClass(p.status)}">${esc(p.statusLabel || "")}</div>
          </div>`).join("")}</div>` : `<div class="empty">还没有提交。写下一件你当天是怎么找到线索的即可。</div>`;
      } else if (shareCache.loaded) {
        const methods = shareCache.methods || [];
        body = methods.length ? `<div class="list">${methods.map((s) => `
          <div class="row-file" data-share-skill="${esc(s.slug)}" role="button" tabindex="0">
            <div class="file-icon" aria-hidden="true"><span class="ext">MD</span></div>
            <div>
              <div class="row-title">${esc(s.name)}</div>
              <div class="row-meta">${esc(skillListMeta(s))}</div>
            </div>
            <span class="file-chip">SKILL.md</span>
          </div>`).join("")}</div>` : `<div class="empty">还没有已确认的方法。</div>`;
      }
      return shareChrome(onMine ? "经验分享" : "已分享的方法") + `
        <div class="share-page">
          <div class="page-head">
            <div>
              <h1 class="page-title">经验分享</h1>
              <p class="dek">${dek}</p>
            </div>
            <button type="button" class="btn-primary" data-share-new>提交经验</button>
          </div>
          <div class="tabs">
            <button type="button" class="tab ${onMine ? "is-on" : ""}" data-share-tab="mine">我的提交</button>
            <button type="button" class="tab ${onMine ? "" : "is-on"}" data-share-tab="methods">已分享的方法</button>
          </div>
          ${body}
        </div>`;
    }

    function shareSubmitHtml() {
      const thumbs = shareDraftImages.map((img, i) => `
        <div class="thumb">
          <img src="${esc(img.preview)}" alt="附图 ${i + 1}" />
          <button type="button" class="thumb-remove" data-share-remove-image="${i}" aria-label="移除附图 ${i + 1}">×</button>
        </div>`).join("");
      return shareChrome("提交经验") + `
        <div class="share-page">
          <a class="back" href="#share" data-share-home>返回经验分享</a>
          <div class="page-head" style="margin-top:16px;">
            <div>
              <h1 class="page-title">提交经验</h1>
              <p class="dek">写下当天是怎么找到这条线索的。不必一次写完。若还有不清楚的地方，发送后阿兰会在这条记录下提问。</p>
            </div>
          </div>
          <form class="form" id="share-form" action="#" onsubmit="return false;">
            <div>
              <label class="field-label" for="share-title">标题</label>
              <input class="input" id="share-title" maxlength="80" />
            </div>
            <div>
              <label class="field-label" for="share-body">过程</label>
              <textarea class="textarea" id="share-body" maxlength="8000"></textarea>
              <p class="hint">可以写你当时的判断、用过的原句或做法。截图里的账号名、证件和私人信息请不要写进来，也不必上传这类材料。</p>
            </div>
            <div>
              <label class="field-label">附图</label>
              <div class="uploads">
                ${thumbs}
                ${shareDraftImages.length < 6 ? `<button type="button" class="upload-add" data-share-add-image>添加图片</button>` : ""}
              </div>
              <input type="file" id="share-file" accept="image/jpeg,image/png,image/webp" hidden multiple />
            </div>
            <div class="form-actions">
              <button type="button" class="btn-primary" data-share-submit>发送</button>
              <span class="form-note">发送后可随时回来补充</span>
            </div>
            <p class="form-error" id="share-form-error" hidden></p>
          </form>
        </div>`;
    }

    function shareFigsHtml(images) {
      const list = images || [];
      if (!list.length) return "";
      return `<div class="figs">${list.map((img, i) => {
        const src = img.url || img.preview || "";
        const label = img.name || ("附图 " + (i + 1));
        return src
          ? `<div class="fig"><img src="${esc(src)}" alt="${esc(label)}" data-share-fig="${esc(src)}" /></div>`
          : `<div class="fig" style="display:flex;align-items:center;justify-content:center;color:#7A7368;font-size:13px;">${esc(label)}</div>`;
      }).join("")}</div>`;
    }

    function shareThreadHtml(post, messages) {
      const pending = post.status === "asking";
      const turns = (messages || []).map((m, i, arr) => {
        const isAlan = m.role === "alan";
        const lastAlan = isAlan && pending && i === arr.length - 1;
        const who = isAlan ? (lastAlan ? "阿兰 · 待回复" : "阿兰") : esc(m.authorName || "我");
        return `<div class="turn ${isAlan ? "turn-alan" : "turn-me"}${lastAlan ? " turn-pending" : ""}">
          <div class="turn-who">${who}</div>
          <div class="turn-body">${esc(m.body)}</div>
        </div>`;
      }).join("");
      const reply = post.status === "published" ? "" : `
        <div class="reply">
          <textarea class="textarea" id="share-reply" placeholder="回复阿兰" maxlength="8000"></textarea>
          <div class="reply-actions">
            <span class="form-note">可以直接在这里补，不必另发一封</span>
            <button type="button" class="btn-primary" data-share-reply="${esc(post.id)}">回复</button>
          </div>
          <p class="form-error" id="share-form-error" hidden></p>
        </div>`;
      const confirmLink = post.status === "pending_confirm"
        ? `<p class="form-note" style="margin-top:8px;"><a href="#share/p/${esc(post.id)}/confirm">查看待确认的方法</a></p>`
        : "";
      const methodLink = post.status === "published" && post.skillSlug
        ? `<p class="form-note" style="margin-top:8px;"><a href="#share/skill/${esc(post.skillSlug)}">查看 SKILL.md</a></p>`
        : "";
      return shareChrome(post.title) + `
        <div class="share-page">
          <a class="back" href="#share" data-share-home>返回经验分享</a>
          <div class="article-head">
            <div class="kicker">我的提交</div>
            <h1 class="article-title">${esc(post.title)}</h1>
            <div class="article-meta">${esc(post.authorName || "")} · ${esc(post.submittedLabel || "")}<span class="status ${shareStatusClass(post.status)}">${esc(shareThreadStatus(post.status))}</span></div>
          </div>
          <div class="xp-body">
            ${String(post.body || "").split(/\n+/).filter(Boolean).map((p) => `<p>${esc(p)}</p>`).join("") || `<p>${esc(post.body || "")}</p>`}
            ${shareFigsHtml(post.images)}
          </div>
          <div class="thread">
            <div class="thread-label">与阿兰的往来</div>
            ${turns || `<div class="empty">发送后，阿兰会在这里提问。</div>`}
            ${confirmLink}
            ${methodLink}
            ${reply}
          </div>
        </div>`;
    }

    function parseSkillMarkdown(markdown) {
      const text = String(markdown || "");
      const fm = text.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
      if (!fm) return { front: "", body: text };
      return { front: fm[1], body: fm[2] };
    }

    function renderFrontMatter(front) {
      const lines = String(front || "").split("\n");
      return lines.map((line) => {
        const m = line.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
        if (m) return `<span class="key">${esc(m[1])}</span><span class="punct">:</span> <span class="val">${esc(m[2])}</span>`;
        if (line.trim() === "---") return `<span class="punct">---</span>`;
        return esc(line);
      }).join("\n");
    }

    function renderMarkdownBody(body) {
      const lines = String(body || "").replace(/\r\n/g, "\n").split("\n");
      const out = [];
      let list = null;
      const flushList = () => {
        if (!list) return;
        out.push(list.type === "ol" ? `<ol>${list.items.join("")}</ol>` : `<ul>${list.items.join("")}</ul>`);
        list = null;
      };
      const pushPara = (buf) => {
        const text = buf.join(" ").trim();
        if (text) out.push(`<p>${esc(text)}</p>`);
      };
      let para = [];
      for (const raw of lines) {
        const line = raw;
        const heading = line.match(/^(#{1,3})\s+(.*)$/);
        const ol = line.match(/^\s*\d+\.\s+(.*)$/);
        const ul = line.match(/^\s*[-*]\s+(.*)$/);
        if (heading) {
          flushList();
          if (para.length) { pushPara(para); para = []; }
          const tag = heading[1].length === 1 ? "h1" : "h2";
          const cls = /整理自/.test(heading[2]) ? "" : "";
          out.push(`<${tag}>${esc(heading[2])}</${tag}>`);
          continue;
        }
        if (ol || ul) {
          if (para.length) { pushPara(para); para = []; }
          const type = ol ? "ol" : "ul";
          if (!list || list.type !== type) { flushList(); list = { type: type, items: [] }; }
          list.items.push(`<li>${esc((ol || ul)[1])}</li>`);
          continue;
        }
        if (!line.trim()) {
          flushList();
          if (para.length) { pushPara(para); para = []; }
          continue;
        }
        flushList();
        para.push(line.trim());
      }
      flushList();
      if (para.length) pushPara(para);
      if (out.length) {
        const last = out[out.length - 1];
        if (/整理自/.test(last)) out[out.length - 1] = last.replace("<p>", '<p class="src">');
      }
      return out.join("");
    }

    function shareSkillViewHtml(skill, backHref, backLabel) {
      const parsed = parseSkillMarkdown(skill.markdown || "");
      const fm = "---\n" + parsed.front + "\n---";
      const meta = skillFileMeta(skill);
      const filename = skillDownloadFilename(skill);
      shareSkillDownload = { filename: filename, text: skill.markdown || "" };
      const href = "data:text/markdown;charset=utf-8," + encodeURIComponent(skill.markdown || "");
      return shareChrome(skill.name || "SKILL.md") + `
        <div class="share-page">
          <a class="back" href="${esc(backHref)}" data-share-link="${esc(backHref)}">${esc(backLabel)}</a>
          <div class="file-path">
            <span>skills</span><span class="sep">/</span>
            <span>${esc(skill.slug || "skill")}</span><span class="sep">/</span>
            <span class="leaf">SKILL.md</span>
          </div>
          <div class="file-head">
            <div class="file-title-row">
              <h1 class="file-title">${esc(skill.name || "")}</h1>
              <span class="file-chip">SKILL.md</span>
              <a class="btn-secondary btn-download" href="${href}" download="${esc(filename)}" data-share-download>下载</a>
            </div>
            <div class="file-meta">${esc(meta)}</div>
          </div>
          <div class="file-frame">
            <div class="file-bar">
              <div class="file-bar-name"><span class="file-dot"></span>SKILL.md</div>
              <div class="file-bar-note">源文件</div>
            </div>
            <div class="md">
              <pre class="fm">${renderFrontMatter(fm)}</pre>
              <div class="md-body">${renderMarkdownBody(parsed.body)}</div>
            </div>
          </div>
        </div>`;
    }

    function shareConfirmHtml(post) {
      const skill = {
        name: post.draftName || post.title,
        slug: post.draftSlug || ("skill-" + post.id),
        markdown: post.draftMarkdown || "",
        authorName: post.authorName,
        confirmedLabel: "尚未发布",
      };
      const parsed = parseSkillMarkdown(skill.markdown);
      return shareChrome("确认方法") + `
        <div class="share-page">
          <a class="back" href="#share/p/${esc(post.id)}" data-share-open="${esc(post.id)}">返回经验分享</a>
          <div class="banner">
            <p>阿兰已根据你的描述，整理出下面的方法。请确认是否与你当时的做法一致。</p>
            <div class="banner-actions">
              <button type="button" class="btn-primary" data-share-confirm="${esc(post.id)}">确认无误</button>
              <button type="button" class="btn-secondary" data-share-revise="${esc(post.id)}">我要修改</button>
            </div>
            <p class="form-error" id="share-form-error" hidden></p>
          </div>
          <div class="file-path">
            <span>skills</span><span class="sep">/</span>
            <span>${esc(skill.slug)}</span><span class="sep">/</span>
            <span class="leaf">SKILL.md</span>
          </div>
          <div class="file-head">
            <div class="file-title-row">
              <h1 class="file-title">${esc(skill.name)}</h1>
              <span class="file-chip">SKILL.md</span>
            </div>
            <div class="file-meta">根据${esc(skill.authorName || "")}的经验整理 · 尚未发布</div>
          </div>
          <div class="file-frame draft-md">
            <div class="file-bar">
              <div class="file-bar-name"><span class="file-dot"></span>SKILL.md</div>
              <div class="file-bar-note">待确认的源文件</div>
            </div>
            <div class="md">
              <pre class="fm">${renderFrontMatter("---\n" + parsed.front + "\n---")}</pre>
              <div class="md-body">${renderMarkdownBody(parsed.body)}</div>
            </div>
          </div>
        </div>`;
    }

    async function loadShareLists() {
      const result = await callFn("experienceApi", { action: "list" });
      shareCache.posts = result.posts || [];
      shareCache.methods = result.methods || [];
      shareCache.loaded = true;
      shareCache.error = "";
    }

    async function renderShare(parts) {
      const app = document.getElementById("app");
      if (!currentUser) {
        document.title = "经验分享 · 红孩子";
        app.innerHTML = shareGateHtml();
        syncOverlays();
        return;
      }
      const rest = parts.slice(1);
      try {
        if (!rest.length || rest[0] === "mine") {
          if (!shareCache.loaded) {
            app.innerHTML = shareListHtml("mine");
            syncOverlays();
            await loadShareLists();
          }
          app.innerHTML = shareListHtml("mine");
        } else if (rest[0] === "methods") {
          if (!shareCache.loaded) {
            app.innerHTML = shareListHtml("methods");
            syncOverlays();
            await loadShareLists();
          }
          app.innerHTML = shareListHtml("methods");
        } else if (rest[0] === "new") {
          app.innerHTML = shareSubmitHtml();
        } else if (rest[0] === "p" && rest[1]) {
          const postId = rest[1];
          const result = await callFn("experienceApi", { action: "get", postId: postId });
          if (rest[2] === "confirm") {
            if (result.post && result.post.status === "published" && result.post.skillSlug) {
              goShare("share/skill/" + result.post.skillSlug);
              return;
            }
            app.innerHTML = shareConfirmHtml(result.post);
          } else {
            app.innerHTML = shareThreadHtml(result.post, result.messages || []);
          }
        } else if (rest[0] === "skill" && rest[1]) {
          const result = await callFn("experienceApi", { action: "getSkill", slug: rest[1] });
          app.innerHTML = shareSkillViewHtml(result.skill, "#share/methods", "返回已分享的方法");
        } else {
          goShare("share");
          return;
        }
      } catch (err) {
        document.title = "经验分享 · 红孩子";
        app.innerHTML = shareChrome("经验分享") + `<div class="share-page"><div class="empty">暂时无法打开这一页，请稍后再试。</div></div>`;
      }
      window.scrollTo(0, 0);
      syncOverlays();
    }

    function showShareError(text) {
      const el = document.getElementById("share-form-error");
      if (!el) return;
      if (!text) { el.hidden = true; el.textContent = ""; return; }
      el.hidden = false;
      el.textContent = text;
    }

    function readFileAsImage(file) {
      return new Promise((resolve, reject) => {
        if (!file || !/^image\/(jpeg|jpg|png|webp)$/i.test(file.type)) {
          reject(new Error("type"));
          return;
        }
        if (file.size > 6 * 1024 * 1024) {
          reject(new Error("size"));
          return;
        }
        const reader = new FileReader();
        reader.onload = function () {
          const img = new Image();
          img.onload = function () {
            const max = 1600;
            let w = img.width;
            let h = img.height;
            if (w > max || h > max) {
              const scale = max / Math.max(w, h);
              w = Math.round(w * scale);
              h = Math.round(h * scale);
            }
            const canvas = document.createElement("canvas");
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext("2d");
            ctx.fillStyle = "#ffffff";
            ctx.fillRect(0, 0, w, h);
            ctx.drawImage(img, 0, 0, w, h);
            const data = canvas.toDataURL("image/jpeg", 0.82);
            resolve({ mime: "image/jpeg", data: data, preview: data });
          };
          img.onerror = () => reject(new Error("image"));
          img.src = String(reader.result || "");
        };
        reader.onerror = () => reject(new Error("read"));
        reader.readAsDataURL(file);
      });
    }

    async function addShareImages(fileList) {
      const files = Array.from(fileList || []);
      for (const file of files) {
        if (shareDraftImages.length >= 6) break;
        try {
          shareDraftImages.push(await readFileAsImage(file));
        } catch (err) {
          showShareError("有的图片未能添加。请使用较小的 JPEG 或 PNG。");
        }
      }
      const title = document.getElementById("share-title");
      const body = document.getElementById("share-body");
      const keepTitle = title ? title.value : "";
      const keepBody = body ? body.value : "";
      const app = document.getElementById("app");
      app.innerHTML = shareSubmitHtml();
      const t2 = document.getElementById("share-title");
      const b2 = document.getElementById("share-body");
      if (t2) t2.value = keepTitle;
      if (b2) b2.value = keepBody;
      syncOverlays();
    }

    async function submitExperience() {
      if (shareBusy) return;
      const titleEl = document.getElementById("share-title");
      const bodyEl = document.getElementById("share-body");
      const title = titleEl ? titleEl.value.trim() : "";
      const body = bodyEl ? bodyEl.value.trim() : "";
      if (!title || !body) {
        showShareError("请填写标题和过程。");
        return;
      }
      shareBusy = true;
      showShareError("");
      const btn = document.querySelector("[data-share-submit]");
      if (btn) btn.disabled = true;
      try {
        const images = shareDraftImages.map((img) => ({ mime: img.mime, data: img.data }));
        const result = await callFn("experienceApi", { action: "submit", title: title, body: body, images: images, displayName: displayNameOf(currentUser) });
        resetShareImages();
        shareCache.loaded = false;
        if (result.post && result.post.id) goShare("share/p/" + result.post.id);
        else goShare("share");
      } catch (err) {
        showShareError("发送未能完成，请稍后再试。");
        if (btn) btn.disabled = false;
      } finally {
        shareBusy = false;
      }
    }

    async function replyExperience(postId) {
      if (shareBusy) return;
      const area = document.getElementById("share-reply");
      const body = area ? area.value.trim() : "";
      if (!body) {
        showShareError("请写下回复再发送。");
        return;
      }
      shareBusy = true;
      const btn = document.querySelector("[data-share-reply]");
      if (btn) btn.disabled = true;
      try {
        const result = await callFn("experienceApi", { action: "reply", postId: postId, body: body });
        shareCache.loaded = false;
        if (result.post && result.post.status === "pending_confirm") goShare("share/p/" + postId + "/confirm");
        else {
          const app = document.getElementById("app");
          app.innerHTML = shareThreadHtml(result.post, result.messages || []);
          window.scrollTo(0, document.body.scrollHeight);
          syncOverlays();
        }
      } catch (err) {
        showShareError("回复未能送出，请稍后再试。");
        if (btn) btn.disabled = false;
      } finally {
        shareBusy = false;
      }
    }

    async function confirmExperience(postId) {
      if (shareBusy) return;
      shareBusy = true;
      try {
        const result = await callFn("experienceApi", { action: "confirm", postId: postId });
        shareCache.loaded = false;
        const slug = (result.skill && result.skill.slug) || (result.post && result.post.skillSlug);
        if (slug) goShare("share/skill/" + slug);
        else goShare("share/methods");
      } catch (err) {
        showShareError("确认未能完成，请稍后再试。");
      } finally {
        shareBusy = false;
      }
    }

    async function reviseExperience(postId) {
      if (shareBusy) return;
      shareBusy = true;
      try {
        await callFn("experienceApi", { action: "revise", postId: postId });
        shareCache.loaded = false;
        goShare("share/p/" + postId);
      } catch (err) {
        showShareError("暂时无法改回讨论，请稍后再试。");
      } finally {
        shareBusy = false;
      }
    }

    function handleShareClick(e) {
      const download = e.target.closest("a.btn-download, [data-share-download]");
      if (download) {
        if (!shareSkillDownload) return false;
        e.preventDefault();
        const blob = new Blob([shareSkillDownload.text], { type: "text/markdown;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = shareSkillDownload.filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
        return true;
      }
      const catalog = e.target.closest("[data-nav-catalog]");
      if (catalog) {
        e.preventDefault();
        if (location.hash) location.hash = "";
        else render();
        return true;
      }
      const shareNav = e.target.closest("[data-nav-share], [data-share-home]");
      if (shareNav) {
        e.preventDefault();
        goShare("share");
        return true;
      }
      const tab = e.target.closest("[data-share-tab]");
      if (tab) {
        e.preventDefault();
        goShare(tab.getAttribute("data-share-tab") === "methods" ? "share/methods" : "share");
        return true;
      }
      const neu = e.target.closest("[data-share-new]");
      if (neu) {
        e.preventDefault();
        resetShareImages();
        goShare("share/new");
        return true;
      }
      const open = e.target.closest("[data-share-open]");
      if (open) {
        e.preventDefault();
        goShare("share/p/" + open.getAttribute("data-share-open"));
        return true;
      }
      const skill = e.target.closest("[data-share-skill]");
      if (skill) {
        e.preventDefault();
        goShare("share/skill/" + skill.getAttribute("data-share-skill"));
        return true;
      }
      const link = e.target.closest("[data-share-link]");
      if (link) {
        e.preventDefault();
        const href = link.getAttribute("data-share-link") || "#share";
        location.hash = href.replace(/^#/, "");
        return true;
      }
      const addImg = e.target.closest("[data-share-add-image]");
      if (addImg) {
        e.preventDefault();
        const input = document.getElementById("share-file");
        if (input) input.click();
        return true;
      }
      const remove = e.target.closest("[data-share-remove-image]");
      if (remove) {
        e.preventDefault();
        const idx = Number(remove.getAttribute("data-share-remove-image"));
        if (!Number.isNaN(idx)) shareDraftImages.splice(idx, 1);
        const title = document.getElementById("share-title");
        const body = document.getElementById("share-body");
        const keepTitle = title ? title.value : "";
        const keepBody = body ? body.value : "";
        document.getElementById("app").innerHTML = shareSubmitHtml();
        const t2 = document.getElementById("share-title");
        const b2 = document.getElementById("share-body");
        if (t2) t2.value = keepTitle;
        if (b2) b2.value = keepBody;
        syncOverlays();
        return true;
      }
      const submit = e.target.closest("[data-share-submit]");
      if (submit) { e.preventDefault(); submitExperience(); return true; }
      const reply = e.target.closest("[data-share-reply]");
      if (reply) { e.preventDefault(); replyExperience(reply.getAttribute("data-share-reply")); return true; }
      const confirm = e.target.closest("[data-share-confirm]");
      if (confirm) { e.preventDefault(); confirmExperience(confirm.getAttribute("data-share-confirm")); return true; }
      const revise = e.target.closest("[data-share-revise]");
      if (revise) { e.preventDefault(); reviseExperience(revise.getAttribute("data-share-revise")); return true; }
      const fig = e.target.closest("[data-share-fig]");
      if (fig) {
        const box = document.getElementById("lightbox");
        if (box) {
          box.querySelector("img").src = fig.getAttribute("data-share-fig");
          box.classList.add("show");
        }
        return true;
      }
      return false;
    }

    document.addEventListener("change", function (e) {
      if (e.target && e.target.id === "share-file") {
        addShareImages(e.target.files);
        e.target.value = "";
      }
    });
