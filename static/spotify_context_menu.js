/* ============================================================================
 * AURA MUSIC — SPOTIFY CONTEXT MENU, PLAYLIST CRUD & CREDITS MODALS (Phase 2)
 * Reusable viewport-clamped context menus + Playlist Create/Edit/Cover Upload
 * + Local Folders + Track Credits Modal. Eco-RAM & memory-leak safe.
 * ============================================================================ */
(function () {
  let activeMenuEl = null;
  let activeSubmenuEl = null;
  let activeModalEl = null;
  let globalListenersBound = false;

  function bridge() {
    return window.AuraSpotifyBridge || null;
  }

  function toast(msg) {
    if (typeof window.showToast === "function") window.showToast(msg);
  }

  function copyText(txt, okMsg = "Link Spotify copiat!") {
    if (!txt) return;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(txt).then(() => toast(okMsg)).catch(() => {});
    }
  }

  function closeSubmenu() {
    if (activeSubmenuEl) {
      activeSubmenuEl.remove();
      activeSubmenuEl = null;
    }
  }

  function closeMenu() {
    closeSubmenu();
    if (activeMenuEl) {
      activeMenuEl.remove();
      activeMenuEl = null;
    }
  }

  function closeModal() {
    if (activeModalEl) {
      activeModalEl.remove();
      activeModalEl = null;
    }
  }

  function bindGlobalDismiss() {
    if (globalListenersBound) return;
    globalListenersBound = true;
    document.addEventListener("mousedown", (e) => {
      if (activeMenuEl && !activeMenuEl.contains(e.target) && (!activeSubmenuEl || !activeSubmenuEl.contains(e.target))) {
        closeMenu();
      }
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        if (activeMenuEl) {
          closeMenu();
        } else if (activeModalEl) {
          closeModal();
        }
      }
    });
    window.addEventListener("resize", closeMenu);
    window.addEventListener("scroll", (e) => {
      if (activeMenuEl && !activeMenuEl.contains(e.target) && (!activeSubmenuEl || !activeSubmenuEl.contains(e.target))) {
        closeMenu();
      }
    }, true);
  }

  function clampToViewport(menuEl, x, y) {
    menuEl.style.left = `${x}px`;
    menuEl.style.top = `${y}px`;
    document.body.appendChild(menuEl);
    const rect = menuEl.getBoundingClientRect();
    const pad = 10;
    let nx = x;
    let ny = y;
    if (rect.right > window.innerWidth - pad) {
      nx = Math.max(pad, window.innerWidth - rect.width - pad);
    }
    if (rect.bottom > window.innerHeight - pad) {
      ny = Math.max(pad, window.innerHeight - rect.height - pad);
    }
    menuEl.style.left = `${Math.round(nx)}px`;
    menuEl.style.top = `${Math.round(ny)}px`;
  }

  function clampSubmenu(subEl, anchorRect) {
    document.body.appendChild(subEl);
    const rect = subEl.getBoundingClientRect();
    const pad = 10;
    let nx = anchorRect.right + 4;
    if (nx + rect.width > window.innerWidth - pad) {
      nx = Math.max(pad, anchorRect.left - rect.width - 4);
    }
    let ny = anchorRect.top - 4;
    if (ny + rect.height > window.innerHeight - pad) {
      ny = Math.max(pad, window.innerHeight - rect.height - pad);
    }
    subEl.style.left = `${Math.round(nx)}px`;
    subEl.style.top = `${Math.round(ny)}px`;
  }

  function makeMenuItem(label, onClick, opts = {}) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `sp-ctx-item ${opts.danger ? "danger" : ""}`;
    const left = document.createElement("span");
    left.className = "sp-ctx-item-left";
    if (opts.icon) left.innerHTML = opts.icon;
    const txt = document.createElement("span");
    txt.textContent = label;
    left.appendChild(txt);
    btn.appendChild(left);
    if (opts.arrow) {
      const arr = document.createElement("span");
      arr.textContent = "▸";
      arr.style.opacity = "0.7";
      btn.appendChild(arr);
    }
    if (!opts.arrow) {
      btn.addEventListener("mouseenter", () => {
        if (activeMenuEl && activeMenuEl.contains(btn)) {
          closeSubmenu();
        }
      });
    }
    if (onClick) {
      btn.onclick = (e) => {
        e.stopPropagation();
        if (!opts.keepOpen) closeMenu();
        onClick();
      };
    }
    return btn;
  }

  function makeSep() {
    const d = document.createElement("div");
    d.className = "sp-ctx-sep";
    return d;
  }

  /* =========================================================================
     CLIENT-SIDE IMAGE COMPRESSION TO STRICT JPEG BASE64 <= 256 KB (SPOTIFY API)
     ========================================================================= */
  async function compressImageToJpegBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error("Nu s-a putut citi fișierul imagine."));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error("Fișier imagine invalid."));
        img.onload = () => {
          let maxDim = 640;
          let quality = 0.88;
          let dataUrl = "";
          let b64 = "";
          for (let attempt = 0; attempt < 10; attempt++) {
            const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
            const w = Math.max(64, Math.round(img.width * scale));
            const h = Math.max(64, Math.round(img.height * scale));
            const cv = document.createElement("canvas");
            cv.width = w;
            cv.height = h;
            const ctx = cv.getContext("2d");
            ctx.fillStyle = "#0b0f17";
            ctx.fillRect(0, 0, w, h);
            ctx.drawImage(img, 0, 0, w, h);
            dataUrl = cv.toDataURL("image/jpeg", quality);
            b64 = dataUrl.split(",")[1] || "";
            if (b64.length <= 248000) break;
            quality = Math.max(0.32, quality - 0.12);
            if (attempt >= 4) maxDim = Math.max(280, Math.round(maxDim * 0.78));
          }
          if (b64.length > 256000) {
            reject(new Error("Imaginea este prea mare chiar și după compresie (limita Spotify: 256 KB)."));
            return;
          }
          resolve({ base64: b64, dataUrl, kb: Math.round((b64.length / 1024) * 10) / 10 });
        };
        img.src = String(reader.result || "");
      };
      reader.readAsDataURL(file);
    });
  }

  /* =========================================================================
     PLAYLIST CREATE / EDIT MODAL (WITH COVER UPLOAD & UNFOLLOW/DELETE)
     ========================================================================= */
  function openPlaylistModal(mode = "create", pl = null, initialTrackUris = []) {
    closeMenu();
    closeModal();
    bindGlobalDismiss();

    const isEdit = mode === "edit" && pl && pl.id;
    let pendingCoverB64 = "";

    const backdrop = document.createElement("div");
    backdrop.className = "sp-modal-backdrop";
    backdrop.onclick = (e) => {
      if (e.target === backdrop) closeModal();
    };

    const card = document.createElement("div");
    card.className = "sp-modal-card animate-pop";
    const covSrc = isEdit && pl.thumbnail ? (typeof resolveCoverSrc === "function" ? resolveCoverSrc(pl.thumbnail) : pl.thumbnail) : "";

    card.innerHTML = `
      <div class="sp-modal-head">
        <h3>${isEdit ? "Editează detalii playlist" : "Creează playlist nou"}</h3>
        <button type="button" class="tb-icon-btn" id="spPlModalClose">✕</button>
      </div>
      <div class="sp-modal-body custom-scroll">
        <div class="${isEdit ? "sp-pl-edit-grid" : ""}">
          ${isEdit ? `
            <div>
              <label class="sp-cover-picker" title="Alege copertă nouă (JPEG < 256 KB)">
                <img id="spPlCoverPreview" alt="" hidden />
                <span id="spPlCoverEmpty" style="font-size:11px;color:var(--txt-muted);text-align:center;padding:8px">Alege copertă</span>
                <div class="sp-cover-picker-ov">
                  <span>Schimbă coperta</span>
                  <small style="opacity:0.8;font-size:9.5px">Auto-compresie &lt;256KB</small>
                </div>
                <input type="file" id="spPlCoverFile" accept="image/*" hidden />
              </label>
              <div id="spPlCoverInfo" style="font-size:10.5px;color:var(--accent-2);margin-top:6px;text-align:center"></div>
            </div>
          ` : ""}
          <div style="display:flex;flex-direction:column;gap:12px">
            <div class="sp-field">
              <label for="spPlNameInp">Nume playlist</label>
              <input type="text" id="spPlNameInp" maxlength="100" placeholder="ex: Late Night Drive" />
            </div>
            <div class="sp-field">
              <label for="spPlDescInp">Descriere</label>
              <textarea id="spPlDescInp" rows="3" maxlength="300" placeholder="Descriere opțională..."></textarea>
            </div>
            <label class="sw-item" style="padding:8px 10px;border-radius:10px;background:rgba(255,255,255,0.03);border:1px solid var(--border-hairline)">
              <span><strong>Playlist Public</strong> (vizibil pe profilul tău Spotify)</span>
              <input type="checkbox" id="spPlPublicChk" />
              <span class="sw-slider"></span>
            </label>
          </div>
        </div>
      </div>
      <div class="sp-modal-foot">
        <div>
          ${isEdit ? `<button type="button" class="mini-btn ghost" id="spPlDeleteBtn" style="color:#fda4af">Șterge / Unfollow</button>` : ""}
        </div>
        <div style="display:flex;gap:8px">
          <button type="button" class="obsidian-pill-btn" id="spPlCancelBtn">Anulează</button>
          <button type="button" class="sp-play-all-btn" id="spPlSaveBtn" style="height:34px;padding:0 18px">
            ${isEdit ? "Salvează" : "Creează"}
          </button>
        </div>
      </div>
    `;

    backdrop.appendChild(card);
    document.body.appendChild(backdrop);
    activeModalEl = backdrop;

    if (isEdit && covSrc) {
      const prevImg = card.querySelector("#spPlCoverPreview");
      const emptyEl = card.querySelector("#spPlCoverEmpty");
      if (prevImg) {
        prevImg.src = covSrc;
        prevImg.hidden = false;
      }
      if (emptyEl) emptyEl.hidden = true;
    }

    const nameInp = card.querySelector("#spPlNameInp");
    const descInp = card.querySelector("#spPlDescInp");
    const pubChk = card.querySelector("#spPlPublicChk");
    if (isEdit) {
      nameInp.value = pl.name || pl.title || "";
      descInp.value = pl.description || "";
      pubChk.checked = Boolean(pl.public);
    } else {
      nameInp.value = "";
      pubChk.checked = false;
    }
    setTimeout(() => nameInp.focus(), 40);

    card.querySelector("#spPlModalClose").onclick = closeModal;
    card.querySelector("#spPlCancelBtn").onclick = closeModal;

    const fileInp = card.querySelector("#spPlCoverFile");
    if (fileInp) {
      fileInp.onchange = async () => {
        const f = fileInp.files && fileInp.files[0];
        if (!f) return;
        const infoEl = card.querySelector("#spPlCoverInfo");
        if (infoEl) infoEl.textContent = "Se comprimă imaginea...";
        try {
          const res = await compressImageToJpegBase64(f);
          pendingCoverB64 = res.base64;
          const imgPrev = card.querySelector("#spPlCoverPreview");
          const emptyLbl = card.querySelector("#spPlCoverEmpty");
          if (imgPrev) {
            imgPrev.src = res.dataUrl;
            imgPrev.hidden = false;
          }
          if (emptyLbl) emptyLbl.hidden = true;
          if (infoEl) infoEl.textContent = `Gata: ${res.kb} KB / 256 KB JPEG`;
        } catch (err) {
          pendingCoverB64 = "";
          if (infoEl) infoEl.textContent = err.message;
          toast(err.message);
        }
      };
    }

    const delBtn = card.querySelector("#spPlDeleteBtn");
    if (delBtn && isEdit) {
      delBtn.onclick = () => confirmUnfollowPlaylist(pl);
    }

    card.querySelector("#spPlSaveBtn").onclick = async () => {
      const name = nameInp.value.trim();
      const description = descInp.value.trim();
      const isPublic = pubChk.checked;
      if (!name) {
        toast("Introdu un nume pentru playlist.");
        nameInp.focus();
        return;
      }
      const saveBtn = card.querySelector("#spPlSaveBtn");
      saveBtn.disabled = true;
      saveBtn.textContent = "Se salvează...";
      try {
        if (isEdit) {
          const r = await fetch(`/api/spotify/playlists/${encodeURIComponent(pl.id)}/details`, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ name, description, public: isPublic }),
          });
          const d = await r.json();
          if (!r.ok) throw new Error(d.detail || "Eroare la actualizarea playlist-ului.");
          if (pendingCoverB64) {
            const rc = await fetch(`/api/spotify/playlists/${encodeURIComponent(pl.id)}/image`, {
              method: "PUT",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ image_base64: pendingCoverB64 }),
            });
            const dc = await rc.json();
            if (!rc.ok) throw new Error(dc.detail || "Detaliile au fost salvate, dar coperta a eșuat (reconectează pt. ugc-image-upload).");
          }
          closeModal();
          toast(`Playlist actualizat: ${name}`);
          const br = bridge();
          if (br) {
            await br.refreshPlaylists();
            if (br.sp && br.sp.activeTab === `playlist:${pl.id}`) {
              setTimeout(() => br.openPlaylist(pl.id), 350);
            }
          }
        } else {
          const r = await fetch("/api/spotify/playlists/create", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ name, description, public: isPublic }),
          });
          const created = await r.json();
          if (!r.ok) throw new Error(created.detail || "Nu s-a putut crea playlist-ul.");
          if (Array.isArray(initialTrackUris) && initialTrackUris.length && created.id) {
            await fetch(`/api/spotify/playlists/${encodeURIComponent(created.id)}/tracks`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ uris: initialTrackUris }),
            }).catch(() => {});
          }
          closeModal();
          toast(`Playlist creat: ${created.name || name}`);
          const br = bridge();
          if (br) {
            await br.refreshPlaylists();
            if (created.id) br.openPlaylist(created.id);
          }
        }
      } catch (err) {
        toast(err.message);
        saveBtn.disabled = false;
        saveBtn.textContent = isEdit ? "Salvează" : "Creează";
      }
    };
  }

  function confirmUnfollowPlaylist(pl) {
    if (!pl || !pl.id) return;
    closeMenu();
    closeModal();
    bindGlobalDismiss();

    const backdrop = document.createElement("div");
    backdrop.className = "sp-modal-backdrop";
    backdrop.onclick = (e) => { if (e.target === backdrop) closeModal(); };
    const card = document.createElement("div");
    card.className = "sp-modal-card animate-pop";
    card.style.maxWidth = "400px";
    card.innerHTML = `
      <div class="sp-modal-head">
        <h3>Șterge / Nu mai urmări</h3>
        <button type="button" class="tb-icon-btn" id="spDelClose">✕</button>
      </div>
      <div class="sp-modal-body">
        <p style="font-size:13px;color:#cbd5e1;line-height:1.5">
          Sigur vrei să elimini playlist-ul <strong id="spDelPlTitle" style="color:#fff"></strong> din biblioteca ta Spotify?
        </p>
      </div>
      <div class="sp-modal-foot">
        <span></span>
        <div style="display:flex;gap:8px">
          <button type="button" class="obsidian-pill-btn" id="spDelCancel">Anulează</button>
          <button type="button" class="sp-play-all-btn" id="spDelConfirm" style="background:#f43f5e;color:#fff;box-shadow:0 6px 18px rgba(244,63,94,0.35)">Confirmă</button>
        </div>
      </div>
    `;
    card.querySelector("#spDelPlTitle").textContent = pl.name || pl.title || "Playlist";
    backdrop.appendChild(card);
    document.body.appendChild(backdrop);
    activeModalEl = backdrop;

    if (isEdit && covSrc) {
      const prevImg = card.querySelector("#spPlCoverPreview");
      const emptyEl = card.querySelector("#spPlCoverEmpty");
      if (prevImg) {
        prevImg.src = covSrc;
        prevImg.hidden = false;
      }
      if (emptyEl) emptyEl.hidden = true;
    }

    card.querySelector("#spDelClose").onclick = closeModal;
    card.querySelector("#spDelCancel").onclick = closeModal;
    card.querySelector("#spDelConfirm").onclick = async () => {
      try {
        const r = await fetch(`/api/spotify/playlists/${encodeURIComponent(pl.id)}`, { method: "DELETE" });
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(d.detail || "Nu s-a putut elimina playlist-ul.");
        closeModal();
        toast(`Eliminat din bibliotecă: ${pl.name || pl.title}`);
        const br = bridge();
        if (br) {
          await br.refreshPlaylists();
          if (br.sp && br.sp.activeTab === `playlist:${pl.id}`) br.openHome();
        }
      } catch (err) {
        toast(err.message);
      }
    };
  }

  /* =========================================================================
     LOCAL FOLDER CREATE / RENAME MODAL
     ========================================================================= */
  function openFolderModal(existingFolder = null) {
    closeMenu();
    closeModal();
    bindGlobalDismiss();

    const isRename = Boolean(existingFolder && existingFolder.id);
    const backdrop = document.createElement("div");
    backdrop.className = "sp-modal-backdrop";
    backdrop.onclick = (e) => { if (e.target === backdrop) closeModal(); };
    const card = document.createElement("div");
    card.className = "sp-modal-card animate-pop";
    card.style.maxWidth = "390px";
    card.innerHTML = `
      <div class="sp-modal-head">
        <h3>${isRename ? "Redenumește folder local" : "Creează folder local"}</h3>
        <button type="button" class="tb-icon-btn" id="spFldClose">✕</button>
      </div>
      <div class="sp-modal-body">
        <div class="sp-field">
          <label for="spFldNameInp">Nume folder</label>
          <input type="text" id="spFldNameInp" maxlength="60" placeholder="ex: Workout, Chill, Favorites" />
        </div>
        <p style="font-size:11.5px;color:var(--txt-secondary);line-height:1.4">
          Folderele locale îți organizează vizual playlist-urile în NOXTRIX (salvate local). Poți muta playlist-uri în folder prin click dreapta sau drag &amp; drop.
        </p>
      </div>
      <div class="sp-modal-foot">
        <span></span>
        <div style="display:flex;gap:8px">
          <button type="button" class="obsidian-pill-btn" id="spFldCancel">Anulează</button>
          <button type="button" class="sp-play-all-btn" id="spFldSave" style="height:34px;padding:0 18px">${isRename ? "Salvează" : "Creează"}</button>
        </div>
      </div>
    `;
    backdrop.appendChild(card);
    document.body.appendChild(backdrop);
    activeModalEl = backdrop;

    if (isEdit && covSrc) {
      const prevImg = card.querySelector("#spPlCoverPreview");
      const emptyEl = card.querySelector("#spPlCoverEmpty");
      if (prevImg) {
        prevImg.src = covSrc;
        prevImg.hidden = false;
      }
      if (emptyEl) emptyEl.hidden = true;
    }

    const inp = card.querySelector("#spFldNameInp");
    if (isRename) inp.value = existingFolder.name || "";
    setTimeout(() => inp.focus(), 40);

    card.querySelector("#spFldClose").onclick = closeModal;
    card.querySelector("#spFldCancel").onclick = closeModal;
    const submit = () => {
      const nm = inp.value.trim();
      if (!nm) return;
      const br = bridge();
      if (br && typeof br.saveLocalFolder === "function") {
        br.saveLocalFolder(isRename ? existingFolder.id : null, nm);
      }
      closeModal();
    };
    card.querySelector("#spFldSave").onclick = submit;
    inp.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); submit(); } };
  }

  /* =========================================================================
     TRACK CREDITS MODAL
     ========================================================================= */
  async function openCreditsModal(tr) {
    if (!tr) return;
    closeMenu();
    closeModal();
    bindGlobalDismiss();

    const backdrop = document.createElement("div");
    backdrop.className = "sp-modal-backdrop";
    backdrop.onclick = (e) => { if (e.target === backdrop) closeModal(); };
    const card = document.createElement("div");
    card.className = "sp-modal-card animate-pop";
    card.style.maxWidth = "440px";
    card.innerHTML = `
      <div class="sp-modal-head">
        <h3>Credite piesă</h3>
        <button type="button" class="tb-icon-btn" id="spCredClose">✕</button>
      </div>
      <div class="sp-modal-body custom-scroll" id="spCredBody">
        <div class="empty-box" style="padding:18px">Se încarcă detaliile piesei...</div>
      </div>
    `;
    backdrop.appendChild(card);
    document.body.appendChild(backdrop);
    activeModalEl = backdrop;

    if (isEdit && covSrc) {
      const prevImg = card.querySelector("#spPlCoverPreview");
      const emptyEl = card.querySelector("#spPlCoverEmpty");
      if (prevImg) {
        prevImg.src = covSrc;
        prevImg.hidden = false;
      }
      if (emptyEl) emptyEl.hidden = true;
    }
    card.querySelector("#spCredClose").onclick = closeModal;

    let extra = {};
    if (tr.id) {
      try {
        const r = await fetch(`/api/spotify/track/${encodeURIComponent(tr.id)}/credits`);
        if (r.ok) extra = await r.json();
      } catch (_) {}
    }

    const fullTr = (extra && extra.track && extra.track.title) ? extra.track : tr;
    const br = bridge();
    const djInfo = (br && br.sp && br.sp.djMeta && fullTr.id) ? br.sp.djMeta[fullTr.id] : null;
    const bpmVal = (extra && extra.bpm) || (djInfo && djInfo.bpm) || "";
    const durFmt = typeof formatDuration === "function" ? formatDuration(fullTr.duration || Math.round((fullTr.duration_ms || 0) / 1000)) : "";

    const body = card.querySelector("#spCredBody");
    body.innerHTML = `<div class="sp-credits-list"></div>`;
    const list = body.querySelector(".sp-credits-list");

    const addRow = (lbl, val, clickFn = null) => {
      if (!val) return;
      const row = document.createElement("div");
      row.className = "sp-credit-row";
      row.innerHTML = `<span></span><strong></strong>`;
      row.querySelector("span").textContent = lbl;
      const st = row.querySelector("strong");
      st.textContent = String(val);
      if (clickFn) {
        st.className = "sp-link-inline";
        st.onclick = () => { closeModal(); clickFn(); };
      }
      list.appendChild(row);
    };

    addRow("Titlu", fullTr.title);
    addRow("Interpreți", fullTr.artist, () => {
      const first = (fullTr.artists_meta && fullTr.artists_meta[0]) || null;
      if (br) br.openArtist(first ? first.id : "", first ? first.name : fullTr.artist);
    });
    addRow("Album", fullTr.album, fullTr.album_id ? () => { if (br) br.openAlbum(fullTr.album_id); } : null);
    addRow("An lansare", fullTr.release_date || fullTr.year);
    addRow("Durată", durFmt);
    if (extra.label || fullTr.label) addRow("Casă de discuri", extra.label || fullTr.label);
    if (extra.isrc || fullTr.isrc) addRow("ISRC", extra.isrc || fullTr.isrc);
    if (bpmVal) addRow("Tempo (BPM)", `${bpmVal} BPM${djInfo && djInfo.camelot ? " • Key " + djInfo.camelot : ""}`);
    if (fullTr.popularity) addRow("Popularitate Spotify", `${fullTr.popularity} / 100`);
    if (extra.copyrights && extra.copyrights.length) {
      addRow("Drepturi de autor", extra.copyrights.map((c) => c.text).join(" | "));
    }
  }

  /* =========================================================================
     TRACK CONTEXT MENU (SINGLE OR MULTI-SELECT)
     ========================================================================= */
  function openTrackMenu(event, tracksArr, ctx = {}) {
    event.preventDefault();
    event.stopPropagation();
    closeMenu();
    bindGlobalDismiss();

    const tracks = Array.isArray(tracksArr) ? tracksArr.filter(Boolean) : [tracksArr].filter(Boolean);
    if (!tracks.length) return;
    const primary = tracks[0];
    const isMulti = tracks.length > 1;
    const uris = tracks.map((t) => t.uri).filter(Boolean);
    const br = bridge();
    const sp = br ? br.sp : null;

    const menu = document.createElement("div");
    menu.className = "sp-ctx-menu animate-pop";

    if (isMulti) {
      const hdr = document.createElement("div");
      hdr.className = "sp-ctx-header";
      hdr.textContent = `${tracks.length} piese selectate`;
      menu.appendChild(hdr);
    }

    // 1. Redă acum
    menu.appendChild(
      makeMenuItem(isMulti ? `Redă acum (${tracks.length} piese)` : "Redă acum", () => {
        if (br && uris.length) br.playTracks(uris, primary);
      })
    );

    // 2. Adaugă în coadă (rutează automat în coada comună Jam când ești într-o cameră Jam!)
    const inJamNow = Boolean(window.AuraSpotifyJam && window.AuraSpotifyJam.isInRoom && window.AuraSpotifyJam.isInRoom());
    menu.appendChild(
      makeMenuItem(
        inJamNow
          ? (isMulti ? `Adaugă ${tracks.length} piese în coada Jam` : "Adaugă în coada Jam")
          : (isMulti ? `Adaugă ${tracks.length} piese în coadă` : "Adaugă în coadă"),
        async () => {
          if (inJamNow) {
            for (const t of tracks.slice(0, 15)) {
              window.AuraSpotifyJam.addTrackToJamQueue(t);
            }
            return;
          }
          if (!br) return;
          let okCnt = 0;
          for (const t of tracks.slice(0, 20)) {
            if (t.uri && (await br.addToQueue(t.uri))) okCnt++;
          }
          toast(okCnt > 1 ? `Adăugate ${okCnt} piese în coadă!` : `Adăugat în coadă: ${primary.title}`);
        }
      )
    );

    menu.appendChild(makeSep());

    // 3. Adaugă în playlist ▸ (Submenu with live search + own playlists + "Playlist nou")
    const addPlBtn = makeMenuItem("Adaugă în playlist", null, { arrow: true, keepOpen: true });
    const showPlaylistSubmenu = () => {
      closeSubmenu();
      const sub = document.createElement("div");
      sub.className = "sp-ctx-submenu animate-pop";
      const inp = document.createElement("input");
      inp.type = "text";
      inp.className = "sp-ctx-sub-search";
      inp.placeholder = "Caută playlist...";
      sub.appendChild(inp);

      const newBtn = makeMenuItem("+ Playlist nou", () => {
        openPlaylistModal("create", null, uris);
      });
      newBtn.style.color = "var(--accent-2)";
      sub.appendChild(newBtn);
      sub.appendChild(makeSep());

      const listEl = document.createElement("div");
      listEl.className = "sp-ctx-sub-list custom-scroll";
      sub.appendChild(listEl);

      const myUid = sp && sp.user ? sp.user.id : "";
      const allPls = (sp && sp.playlists) || [];
      const editablePls = allPls.filter((p) => Boolean(myUid && (p.owner_id === myUid || p.collaborative)));

      const renderSubPls = (filterTxt = "") => {
        listEl.innerHTML = "";
        const q = filterTxt.trim().toLowerCase();
        const filtered = q ? editablePls.filter((p) => (p.name || "").toLowerCase().includes(q)) : editablePls;
        if (!filtered.length) {
          listEl.innerHTML = `<div style="padding:8px;font-size:11px;color:var(--txt-muted)">Niciun playlist găsit.</div>`;
          return;
        }
        for (const pl of filtered) {
          listEl.appendChild(
            makeMenuItem(pl.name, async () => {
              if (br && typeof br.addTracksToPlaylist === "function") {
                await br.addTracksToPlaylist(pl.id, uris, pl.name);
              }
            })
          );
        }
      };
      renderSubPls();
      inp.oninput = () => renderSubPls(inp.value);
      inp.onclick = (e) => e.stopPropagation();

      activeSubmenuEl = sub;
      clampSubmenu(sub, addPlBtn.getBoundingClientRect());
      setTimeout(() => inp.focus(), 20);
    };
    addPlBtn.onmouseenter = showPlaylistSubmenu;
    addPlBtn.onclick = (e) => { e.stopPropagation(); showPlaylistSubmenu(); };
    menu.appendChild(addPlBtn);

    // 4. Elimină din acest playlist (ONLY on owned playlists)
    if (ctx.isOwnedPlaylist && ctx.playlistId) {
      menu.appendChild(
        makeMenuItem(isMulti ? `Elimină ${tracks.length} piese din playlist` : "Elimină din acest playlist", async () => {
          if (br && typeof br.removeTracksFromPlaylist === "function") {
            await br.removeTracksFromPlaylist(ctx.playlistId, uris);
          }
        }, { danger: true })
      );
    }

    // 5. Salvează / Elimină din Melodii Apreciate
    const isLiked = Boolean(primary.liked || (sp && sp.likedIds && sp.likedIds.has(primary.id)));
    menu.appendChild(
      makeMenuItem(
        isMulti
          ? `Salvează ${tracks.length} piese în Apreciate`
          : (isLiked ? "Elimină din Melodii Apreciate" : "Salvează în Melodii Apreciate"),
        async () => {
          const nextLike = isMulti ? true : !isLiked;
          for (const t of tracks.slice(0, 25)) {
            if (!t.id) continue;
            const r = await fetch("/api/spotify/like", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ track_id: t.id, like: nextLike }),
            }).catch(() => null);
            if (r && r.ok && br) br.syncLikeState(t.id, nextLike);
          }
          toast(nextLike ? "Salvat în Melodii Apreciate!" : "Eliminat din Melodii Apreciate.");
        }
      )
    );

    menu.appendChild(makeSep());

    // 6. Mergi la Radio piesă
    menu.appendChild(
      makeMenuItem("Mergi la Radio piesă", () => {
        if (window.AuraSpotifyRadio && typeof window.AuraSpotifyRadio.startTrackRadio === "function") {
          window.AuraSpotifyRadio.startTrackRadio(primary);
        } else {
          toast("Se pornește Radio pe baza piesei...");
          if (br && primary.uri) br.playTracks([primary.uri], primary);
        }
      })
    );

    // 7. Mergi la Artist (submenu if multiple artists!)
    const artistsMeta = Array.isArray(primary.artists_meta) && primary.artists_meta.length
      ? primary.artists_meta
      : String(primary.artist || "").split(",").map((s) => ({ id: "", name: s.trim() })).filter((a) => a.name);

    if (artistsMeta.length > 1) {
      const arBtn = makeMenuItem("Mergi la Artist", null, { arrow: true, keepOpen: true });
      const showArSub = () => {
        closeSubmenu();
        const sub = document.createElement("div");
        sub.className = "sp-ctx-submenu animate-pop";
        for (const ar of artistsMeta) {
          sub.appendChild(
            makeMenuItem(ar.name, () => {
              if (br) br.openArtist(ar.id, ar.name);
            })
          );
        }
        activeSubmenuEl = sub;
        clampSubmenu(sub, arBtn.getBoundingClientRect());
      };
      arBtn.onmouseenter = showArSub;
      arBtn.onclick = (e) => { e.stopPropagation(); showArSub(); };
      menu.appendChild(arBtn);
    } else if (artistsMeta.length === 1) {
      menu.appendChild(
        makeMenuItem(`Mergi la Artist (${artistsMeta[0].name})`, () => {
          if (br) br.openArtist(artistsMeta[0].id, artistsMeta[0].name);
        })
      );
    }

    // 8. Mergi la Album
    if (primary.album_id) {
      menu.appendChild(
        makeMenuItem("Mergi la Album", () => {
          if (br) br.openAlbum(primary.album_id);
        })
      );
    }

    menu.appendChild(makeSep());

    // 9. Arată credite
    menu.appendChild(
      makeMenuItem("Arată credite", () => {
        openCreditsModal(primary);
      })
    );

    // 10. Copiază link Spotify
    const link = primary.source_url || (primary.id ? `https://open.spotify.com/track/${primary.id}` : "");
    if (link) {
      menu.appendChild(
        makeMenuItem("Copiază link Spotify", () => copyText(link))
      );
    }

    activeMenuEl = menu;
    clampToViewport(menu, event.clientX, event.clientY);
  }

  /* =========================================================================
     SIDEBAR PLAYLIST CONTEXT MENU
     ========================================================================= */
  function openPlaylistMenu(event, pl) {
    event.preventDefault();
    event.stopPropagation();
    closeMenu();
    bindGlobalDismiss();
    if (!pl || !pl.id) return;

    const br = bridge();
    const sp = br ? br.sp : null;
    const myUid = sp && sp.user ? sp.user.id : "";
    const isOwned = Boolean(myUid && pl.owner_id === myUid);
    const isPinned = Boolean(br && typeof br.isPlaylistPinned === "function" && br.isPlaylistPinned(pl.id));

    const menu = document.createElement("div");
    menu.className = "sp-ctx-menu animate-pop";

    // 1. Redă
    menu.appendChild(
      makeMenuItem("Redă", () => {
        if (br) br.playContext(pl.uri || `spotify:playlist:${pl.id}`);
      })
    );

    // 2. Adaugă în coadă
    menu.appendChild(
      makeMenuItem("Adaugă în coadă", async () => {
        try {
          const r = await fetch(`/api/spotify/playlist/${encodeURIComponent(pl.id)}`);
          const full = await r.json();
          const trs = (full.tracks || []).slice(0, 12);
          let cnt = 0;
          for (const t of trs) {
            if (t.uri && br && (await br.addToQueue(t.uri))) cnt++;
          }
          toast(cnt ? `Adăugate primele ${cnt} piese în coadă!` : "Nu s-a putut adăuga în coadă.");
        } catch (_) {}
      })
    );

    menu.appendChild(makeSep());

    // 3. Fixează / Anulează fixarea
    menu.appendChild(
      makeMenuItem(isPinned ? "Anulează fixarea" : "Fixează în partea de sus", () => {
        if (br && typeof br.togglePinPlaylist === "function") br.togglePinPlaylist(pl.id);
      })
    );

    // Mută în folder local ▸
    const folders = (br && typeof br.getLocalFolders === "function") ? br.getLocalFolders() : [];
    const fldBtn = makeMenuItem("Mută în folder local", null, { arrow: true, keepOpen: true });
    const showFldSub = () => {
      closeSubmenu();
      const sub = document.createElement("div");
      sub.className = "sp-ctx-submenu animate-pop";
      sub.appendChild(
        makeMenuItem("Fără folder (rădăcină)", () => {
          if (br && typeof br.assignPlaylistToFolder === "function") br.assignPlaylistToFolder(pl.id, null);
        })
      );
      if (folders.length) sub.appendChild(makeSep());
      for (const fld of folders) {
        sub.appendChild(
          makeMenuItem(`📁 ${fld.name}`, () => {
            if (br && typeof br.assignPlaylistToFolder === "function") br.assignPlaylistToFolder(pl.id, fld.id);
          })
        );
      }
      sub.appendChild(makeSep());
      sub.appendChild(makeMenuItem("+ Folder nou...", () => openFolderModal(null)));
      activeSubmenuEl = sub;
      clampSubmenu(sub, fldBtn.getBoundingClientRect());
    };
    fldBtn.onmouseenter = showFldSub;
    fldBtn.onclick = (e) => { e.stopPropagation(); showFldSub(); };
    menu.appendChild(fldBtn);

    if (isOwned) {
      menu.appendChild(makeSep());
      // 4. Editează detalii
      menu.appendChild(
        makeMenuItem("Editează detalii", () => openPlaylistModal("edit", pl))
      );
      // 5. Fă Public / Privat
      menu.appendChild(
        makeMenuItem(pl.public ? "Fă Privat" : "Fă Public", async () => {
          try {
            const nextPub = !pl.public;
            const r = await fetch(`/api/spotify/playlists/${encodeURIComponent(pl.id)}/details`, {
              method: "PUT",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ public: nextPub }),
            });
            if (!r.ok) throw new Error("Nu s-a putut schimba vizibilitatea.");
            pl.public = nextPub;
            toast(nextPub ? "Playlist-ul este acum Public." : "Playlist-ul este acum Privat.");
            if (br) br.refreshPlaylists();
          } catch (err) {
            toast(err.message);
          }
        })
      );
    }

    menu.appendChild(makeSep());

    // 6. Copiază link
    const link = pl.source_url || `https://open.spotify.com/playlist/${pl.id}`;
    menu.appendChild(makeMenuItem("Copiază link Spotify", () => copyText(link)));

    // 7. Șterge / Nu mai urmări
    menu.appendChild(
      makeMenuItem(isOwned ? "Șterge playlist" : "Nu mai urmări", () => confirmUnfollowPlaylist(pl), { danger: true })
    );

    activeMenuEl = menu;
    clampToViewport(menu, event.clientX, event.clientY);
  }

  function openFolderContextMenu(event, folder) {
    event.preventDefault();
    event.stopPropagation();
    closeMenu();
    bindGlobalDismiss();
    const br = bridge();
    const menu = document.createElement("div");
    menu.className = "sp-ctx-menu animate-pop";
    menu.appendChild(makeMenuItem("Redenumește folder", () => openFolderModal(folder)));
    menu.appendChild(
      makeMenuItem("Șterge folder (păstrează playlist-urile)", () => {
        if (br && typeof br.deleteLocalFolder === "function") br.deleteLocalFolder(folder.id);
      }, { danger: true })
    );
    activeMenuEl = menu;
    clampToViewport(menu, event.clientX, event.clientY);
  }

  function openCreateMenu(anchorEl) {
    closeMenu();
    bindGlobalDismiss();
    const menu = document.createElement("div");
    menu.className = "sp-ctx-menu animate-pop";
    menu.appendChild(makeMenuItem("+ Creează playlist nou", () => openPlaylistModal("create")));
    menu.appendChild(makeMenuItem("📁 Creează folder local", () => openFolderModal(null)));
    activeMenuEl = menu;
    const r = anchorEl.getBoundingClientRect();
    clampToViewport(menu, r.left, r.bottom + 6);
  }

  window.AuraSpContextMenu = {
    openTrackMenu,
    openPlaylistMenu,
    openFolderContextMenu,
    openCreateMenu,
    openPlaylistModal,
    openFolderModal,
    openCreditsModal,
    confirmUnfollowPlaylist,
    close: closeMenu,
  };
})();
