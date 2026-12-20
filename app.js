'use strict';
/* IUH Pictures — private gallery with 4 sections.
   Pictures live only in this device's IndexedDB; nothing is uploaded. */
var DB_NAME = 'iuh_pictures';
var STORE = 'pictures';
var SECTIONS = [
  { id: 'personal', name: 'Personal Pictures', cls: 'sec-personal',
    icon: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 3.6-6.5 8-6.5s8 2.5 8 6.5"/>' },
  { id: 'ai', name: 'AI Pictures', cls: 'sec-ai',
    icon: '<path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z"/><path d="M19 15l.9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9z"/>' },
  { id: 'screenshot', name: 'Screenshot Pictures', cls: 'sec-screenshot',
    icon: '<rect x="7" y="2.5" width="10" height="19" rx="2.5"/><path d="M10.5 18.5h3"/>' },
  { id: 'work', name: 'Work & Ads', cls: 'sec-work',
    icon: '<rect x="3" y="7.5" width="18" height="12.5" rx="2.5"/><path d="M9 7.5V6a3 3 0 0 1 3-3v0a3 3 0 0 1 3 3v1.5M3 13h18"/>' }
];
var pictures = [];
var galleryOpen = false;
var openSections = {};   /* sectionId -> bool */
var importSection = 'personal';
var objectUrls = [];
var coverUrl = null;
var unlocked = false;
var LOCK_KEY = 'iuh_pictures_lock_v1';
var SESSION_KEY = 'iuh_pictures_unlocked';

function $(id) { return document.getElementById(id); }
function sectionOf(p) {
  return SECTIONS.some(function (s) { return s.id === p.section; }) ? p.section : 'personal';
}
function sectionName(id) {
  var s = SECTIONS.filter(function (x) { return x.id === id; })[0];
  return s ? s.name : id;
}
function fmtSize(bytes) {
  if (!bytes && bytes !== 0) return '';
  var units = ['B', 'KB', 'MB', 'GB'], i = 0, n = bytes;
  while (n >= 1024 && i < units.length - 1) { n /= 1024; i++; }
  return (i === 0 ? n : n.toFixed(n >= 100 ? 0 : 1)) + ' ' + units[i];
}
function fmtDate(ts) {
  var d = new Date(ts);
  return d.toLocaleDateString() + ' ' + d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}
function inSection(id) { return pictures.filter(function (p) { return sectionOf(p) === id; }); }
function sizeOf(list) { return list.reduce(function (s, p) { return s + (p.size || 0); }, 0); }
function setStatus(msg) { $('status').textContent = msg || ''; }


/* ---------- Login / password lock (isi device par) ---------- */
function getLock() {
  try { return JSON.parse(localStorage.getItem(LOCK_KEY) || 'null'); }
  catch (e) { return null; }
}
function randomSalt() {
  var bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.prototype.map.call(bytes, function (b) {
    return ('0' + b.toString(16)).slice(-2);
  }).join('');
}
function sha256Hex(text) {
  if (!crypto.subtle) return Promise.reject(new Error('secure-context'));
  return crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)).then(function (buf) {
    return Array.prototype.map.call(new Uint8Array(buf), function (b) {
      return ('0' + b.toString(16)).slice(-2);
    }).join('');
  });
}
function setPassword(password) {
  var salt = randomSalt();
  return sha256Hex(salt + ':' + password).then(function (hash) {
    localStorage.setItem(LOCK_KEY, JSON.stringify({ salt: salt, hash: hash }));
  });
}
function verifyPassword(password) {
  var lock = getLock();
  if (!lock || !lock.salt || !lock.hash) return Promise.resolve(false);
  return sha256Hex(lock.salt + ':' + password).then(function (hash) {
    return hash === lock.hash;
  });
}
function showLock() {
  unlocked = false;
  document.body.classList.add('locked');
  $('lockScreen').hidden = false;
  var hasPassword = !!getLock();
  $('lockHeading').textContent = hasPassword ? 'Enter your password' : 'Set your password';
  $('lockNote').textContent = hasPassword
    ? 'Gallery unlock karne ke liye apna password likhein. Ye password isi device par gallery lock karta hai, aur aapki pictures bhi isi device mein rehti hain.'
    : 'Pehli dafa apna password set karein. Ye password isi device par gallery lock karta hai, aur aapki pictures bhi isi device mein rehti hain.';
  $('confirmRow').hidden = hasPassword;
  $('lockConfirm').required = !hasPassword;
  $('lockPassword').autocomplete = hasPassword ? 'current-password' : 'new-password';
  $('lockSubmit').textContent = hasPassword ? 'Unlock Gallery' : 'Set Password & Open Gallery';
  $('lockPassword').value = '';
  $('lockConfirm').value = '';
  $('lockError').textContent = '';
  setTimeout(function () { $('lockPassword').focus(); }, 50);
}
function unlockApp() {
  unlocked = true;
  try { sessionStorage.setItem(SESSION_KEY, '1'); } catch (e) {}
  document.body.classList.remove('locked');
  $('lockScreen').hidden = true;
  $('lockPassword').value = '';
  $('lockConfirm').value = '';
}
function lockApp() {
  try { sessionStorage.removeItem(SESSION_KEY); } catch (e) {}
  hideLightbox();
  $('searchInput').value = '';
  setStatus('');
  closeAll();
  if (coverUrl) { URL.revokeObjectURL(coverUrl); coverUrl = null; }
  $('galleryCover').hidden = true;
  $('galleryCover').removeAttribute('src');
  $('galleryCoverIcon').hidden = false;
  $('changePasswordPanel').hidden = true;
  showLock();
}
function wireLock() {
  $('lockForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var password = $('lockPassword').value;
    var hasPassword = !!getLock();
    $('lockError').textContent = '';
    if (!hasPassword) {
      if (password.length < 4) { $('lockError').textContent = 'Password kam az kam 4 characters ka rakhein.'; return; }
      if (password !== $('lockConfirm').value) { $('lockError').textContent = 'Dono password match nahi kar rahe. Dobara check karein.'; return; }
      setPassword(password).then(unlockApp).catch(function () {
        $('lockError').textContent = 'Password set nahi ho saka. Secure browser mein dobara try karein.';
      });
      return;
    }
    verifyPassword(password).then(function (ok) {
      if (ok) unlockApp();
      else {
        $('lockError').textContent = 'Galat password. Dobara sahi password likhein.';
        $('lockPassword').select();
      }
    }).catch(function () {
      $('lockError').textContent = 'Unlock nahi ho saka. Dobara try karein.';
    });
  });
  $('lockBtn').addEventListener('click', lockApp);
  $('changePasswordToggle').addEventListener('click', function () {
    var panel = $('changePasswordPanel');
    panel.hidden = !panel.hidden;
    this.setAttribute('aria-expanded', panel.hidden ? 'false' : 'true');
    $('changePasswordError').textContent = '';
  });
  $('changePasswordForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var current = $('currentPassword').value;
    var next = $('newPassword').value;
    $('changePasswordError').textContent = '';
    if (next.length < 4) { $('changePasswordError').textContent = 'New password kam az kam 4 characters ka rakhein.'; return; }
    if (next !== $('newPasswordConfirm').value) { $('changePasswordError').textContent = 'New password dono jagah match nahi kar raha.'; return; }
    verifyPassword(current).then(function (ok) {
      if (!ok) { $('changePasswordError').textContent = 'Current password galat hai.'; return null; }
      return setPassword(next);
    }).then(function (result) {
      if (result === null) return;
      $('currentPassword').value = ''; $('newPassword').value = ''; $('newPasswordConfirm').value = '';
      $('changePasswordPanel').hidden = true;
      $('changePasswordToggle').setAttribute('aria-expanded', 'false');
      setStatus('Password change ho gaya. Naya password yaad rakhein, reset nahi hoga.');
    }).catch(function () {
      $('changePasswordError').textContent = 'Password change nahi ho saka. Dobara try karein.';
    });
  });
}

/* ---------- IndexedDB ---------- */
function openDb() {
  return new Promise(function (resolve, reject) {
    var req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = function () {
      if (!req.result.objectStoreNames.contains(STORE)) {
        req.result.createObjectStore(STORE, { keyPath: 'id' });
      }
    };
    req.onsuccess = function () { resolve(req.result); };
    req.onerror = function () { reject(req.error); };
  });
}
function tx(mode, fn) {
  return openDb().then(function (db) {
    return new Promise(function (resolve, reject) {
      var t = db.transaction(STORE, mode), holder = {};
      try { fn(t.objectStore(STORE), holder); } catch (e) { reject(e); return; }
      t.oncomplete = function () { resolve(holder.value); };
      t.onerror = function () { reject(t.error); };
      t.onabort = function () { reject(t.error || new Error('Storage full or blocked')); };
    });
  });
}
function loadAll() {
  return tx('readonly', function (store, holder) {
    var req = store.getAll();
    req.onsuccess = function () { holder.value = req.result || []; };
  }).then(function (rows) {
    pictures = (rows || []).sort(function (a, b) { return b.createdAt - a.createdAt; });
  });
}
function saveRecord(rec) { return tx('readwrite', function (store) { store.put(rec); }); }
function deleteRecord(id) { return tx('readwrite', function (store) { store.delete(id); }); }

/* ---------- Rendering ---------- */
function revokeUrls() { objectUrls.forEach(function (u) { URL.revokeObjectURL(u); }); objectUrls = []; }
function query() { return $('searchInput').value.trim().toLowerCase(); }
function matches(p) { var q = query(); return !q || p.name.toLowerCase().indexOf(q) !== -1; }

function renderCover() {
  var img = $('galleryCover'), icon = $('galleryCoverIcon');
  if (coverUrl) { URL.revokeObjectURL(coverUrl); coverUrl = null; }
  if (unlocked && pictures.length && pictures[0].blob) {
    coverUrl = URL.createObjectURL(pictures[0].blob);
    img.src = coverUrl; img.hidden = false; icon.hidden = true;
  } else {
    img.hidden = true; img.removeAttribute('src'); icon.hidden = false;
  }
}
function renderMeta() {
  renderCover();
  $('galleryMeta').textContent = pictures.length + (pictures.length === 1 ? ' picture' : ' pictures') +
    ' · ' + fmtSize(sizeOf(pictures)) + ' · 4 sections';
  renderStorage();
}
function renderStorage() {
  var mine = sizeOf(pictures), el = $('storageText'), fill = $('storageFill');
  function fallback() {
    fill.style.width = '0%';
    el.textContent = 'My pictures size: ' + fmtSize(mine) + ' (saved on this device)';
  }
  if (navigator.storage && navigator.storage.estimate) {
    navigator.storage.estimate().then(function (est) {
      if (!est || !est.quota) return fallback();
      fill.style.width = Math.min(100, (est.usage || 0) / est.quota * 100).toFixed(1) + '%';
      el.textContent = 'Storage on this device: ' + fmtSize(est.usage || 0) + ' used of ' +
        fmtSize(est.quota) + ' available · My pictures: ' + fmtSize(mine);
    }).catch(fallback);
  } else fallback();
}

function deletePicture(p) {
  if (!confirm('Ye picture delete kar dein?\n' + p.name + '\nSection: ' + sectionName(sectionOf(p)))) return;
  deleteRecord(p.id).then(function () {
    pictures = pictures.filter(function (x) { return x.id !== p.id; });
    renderMeta(); renderSections(); setStatus('Picture delete ho gayi.');
  }).catch(function () { setStatus('Delete nahi ho saka. Dobara try karein.'); });
}

function pictureCard(p) {
  var url = URL.createObjectURL(p.blob);
  objectUrls.push(url);
  var card = document.createElement('article'); card.className = 'card';
  var img = document.createElement('img');
  img.className = 'thumb'; img.src = url; img.alt = p.name; img.loading = 'lazy';
  img.addEventListener('click', function () { showLightbox(p, url); });
  var cross = document.createElement('button');
  cross.type = 'button'; cross.className = 'card-cross'; cross.textContent = '×';
  cross.title = 'Delete this picture';
  cross.setAttribute('aria-label', 'Delete picture: ' + p.name);
  cross.addEventListener('click', function (e) {
    e.stopPropagation();
    deletePicture(p);
  });
  var body = document.createElement('div'); body.className = 'card-body';
  var name = document.createElement('p'); name.className = 'card-name'; name.textContent = p.name;
  var meta = document.createElement('p'); meta.className = 'card-meta';
  meta.textContent = fmtSize(p.size) + ' · ' + fmtDate(p.createdAt);
  var actions = document.createElement('div'); actions.className = 'card-actions';
  var dl = document.createElement('button'); dl.type = 'button'; dl.className = 'dl'; dl.textContent = 'Download';
  dl.addEventListener('click', function () {
    var a = document.createElement('a'); a.href = url; a.download = p.name;
    document.body.appendChild(a); a.click(); a.remove();
  });
  var del = document.createElement('button'); del.type = 'button'; del.className = 'del'; del.textContent = 'Delete';
  del.addEventListener('click', function () { deletePicture(p); });
  actions.appendChild(dl); actions.appendChild(del);
  body.appendChild(name); body.appendChild(meta); body.appendChild(actions);
  card.appendChild(img); card.appendChild(cross); card.appendChild(body);
  return card;
}

function renderSections() {
  revokeUrls();
  var wrap = $('sections');
  wrap.innerHTML = '';
  var searching = query() !== '';
  var anyMatch = false;
  SECTIONS.forEach(function (sec) {
    var all = inSection(sec.id);
    var list = all.filter(matches);
    if (searching && list.length) anyMatch = true;
    var isOpen = !!openSections[sec.id];

    var box = document.createElement('div');
    box.className = 'section ' + sec.cls;
    box.id = 'section-' + sec.id;

    var toggle = document.createElement('button');
    toggle.type = 'button'; toggle.className = 'section-toggle';
    toggle.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
    toggle.innerHTML =
      '<span class="section-icon" aria-hidden="true"><svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' + sec.icon + '</svg></span>' +
      '<span class="section-text"><strong></strong><small></small></span>' +
      '<span class="chevron" aria-hidden="true">›</span>';
    toggle.querySelector('strong').textContent = sec.name;
    toggle.querySelector('small').textContent =
      all.length + (all.length === 1 ? ' picture' : ' pictures') + ' · ' + fmtSize(sizeOf(all));
    toggle.addEventListener('click', function () {
      openSections[sec.id] = !openSections[sec.id];
      renderSections();
    });
    box.appendChild(toggle);

    if (isOpen) {
      var body = document.createElement('div'); body.className = 'section-body';
      var tools = document.createElement('div'); tools.className = 'section-tools';
      var imp = document.createElement('button');
      imp.type = 'button'; imp.className = 'btn btn-gold';
      imp.textContent = 'Import to ' + sec.name;
      imp.addEventListener('click', function () {
        importSection = sec.id;
        $('fileInput').click();
      });
      var showing = document.createElement('span'); showing.className = 'showing';
      showing.textContent = list.length ? ('Showing ' + list.length + ' of ' + all.length) : '';
      tools.appendChild(imp); tools.appendChild(showing);
      body.appendChild(tools);
      if (!list.length) {
        var empty = document.createElement('p'); empty.className = 'empty';
        empty.textContent = searching
          ? 'No matching pictures in ' + sec.name + '.'
          : sec.name + ' is empty. Tap Import and choose pictures from your mobile gallery.';
        body.appendChild(empty);
      } else {
        var grid = document.createElement('div'); grid.className = 'grid';
        list.forEach(function (p) { grid.appendChild(pictureCard(p)); });
        body.appendChild(grid);
      }
      box.appendChild(body);
    }
    wrap.appendChild(box);
  });
  $('noMatch').hidden = !(searching && !anyMatch);
}

function setGalleryOpen(next) {
  galleryOpen = next;
  $('galleryBody').hidden = !galleryOpen;
  $('galleryToggle').setAttribute('aria-expanded', galleryOpen ? 'true' : 'false');
  if (galleryOpen) renderSections();
  else { revokeUrls(); $('sections').innerHTML = ''; }
}
function closeAll() {
  openSections = {};
  setGalleryOpen(false);
}

/* ---------- Lightbox ---------- */
function showLightbox(p, url) {
  $('lightboxImg').src = url;
  $('lightboxName').textContent = p.name + ' · ' + sectionName(sectionOf(p)) + ' · ' +
    fmtSize(p.size) + ' · ' + fmtDate(p.createdAt);
  $('lightbox').hidden = false;
}
function hideLightbox() { $('lightbox').hidden = true; $('lightboxImg').src = ''; }

/* ---------- Import ---------- */
function importFiles(files, sectionId) {
  var list = Array.prototype.slice.call(files || []).filter(function (f) {
    return f.type && f.type.indexOf('image/') === 0;
  });
  if (!list.length) { setStatus('Koi picture select nahi hui.'); return; }
  var done = 0, failed = [];
  setStatus(sectionName(sectionId) + ' mein import ho raha hai... 0/' + list.length);
  var chain = Promise.resolve();
  list.forEach(function (file) {
    chain = chain.then(function () {
      var rec = {
        id: 'pic-' + Date.now() + '-' + Math.random().toString(36).slice(2, 9),
        section: sectionId,
        name: file.name || 'picture.jpg',
        mime: file.type, size: file.size, createdAt: Date.now(), blob: file
      };
      return saveRecord(rec).then(function () {
        pictures.unshift(rec); done++;
        setStatus(sectionName(sectionId) + ' mein import ho raha hai... ' + done + '/' + list.length);
      }).catch(function () { failed.push(file.name); });
    });
  });
  chain.then(function () {
    pictures.sort(function (a, b) { return b.createdAt - a.createdAt; });
    renderMeta();
    closeAll(); /* front band rahe, sirf count/status */
    if (failed.length) {
      setStatus(done + ' picture(s) ' + sectionName(sectionId) + ' mein save ho gayin. ' +
        failed.length + ' save nahi ho sakin (storage full?): ' + failed.join(', '));
    } else {
      setStatus(done + ' picture(s) ' + sectionName(sectionId) +
        ' mein save ho gayin. Dekhne ke liye Gallery open karein.');
    }
  });
}

/* ---------- Wire up ---------- */
function init() {
  wireLock();
  $('galleryToggle').addEventListener('click', function () { setGalleryOpen(!galleryOpen); });
  var picker = $('fileInput');
  picker.addEventListener('change', function () {
    importFiles(picker.files, importSection);
    picker.value = '';
  });
  $('searchInput').addEventListener('input', function () {
    if (query() !== '') {
      /* search sab sections mein: matching wale sections open */
      SECTIONS.forEach(function (sec) {
        openSections[sec.id] = inSection(sec.id).some(matches);
      });
      setGalleryOpen(true);
    } else {
      closeAll();
    }
  });
  $('lightboxClose').addEventListener('click', hideLightbox);
  $('lightbox').addEventListener('click', function (e) { if (e.target === $('lightbox')) hideLightbox(); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') hideLightbox(); });

  var sessionOpen = false;
  try { sessionOpen = sessionStorage.getItem(SESSION_KEY) === '1'; } catch (e) {}
  if (getLock() && sessionOpen) unlockApp();
  else showLock();

  /* Install App: blinking button, PWA prompt ya Roman Urdu instruction */
  var deferredInstall = null;
  var installBtn = $('installBtn');
  var installHelp = $('installHelp');
  function isInstalledApp() {
    return (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) ||
      window.navigator.standalone === true;
  }
  function updateInstallButton() {
    installBtn.hidden = isInstalledApp();
    if (isInstalledApp()) installHelp.hidden = true;
  }
  function showInstallHelp() {
    installHelp.textContent = 'App install karne ke liye browser ke menu (⋮) mein ja kar “Install app” ya “Add to Home Screen” par tap karein. iPhone par Share button se “Add to Home Screen” select karein.';
    installHelp.hidden = false;
    installHelp.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
  updateInstallButton();
  if (window.matchMedia) {
    var standaloneQuery = window.matchMedia('(display-mode: standalone)');
    if (standaloneQuery.addEventListener) standaloneQuery.addEventListener('change', updateInstallButton);
  }
  window.addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault();
    deferredInstall = e;
    updateInstallButton();
  });
  window.addEventListener('appinstalled', function () {
    deferredInstall = null;
    installBtn.hidden = true;
    installHelp.hidden = true;
  });
  installBtn.addEventListener('click', function () {
    if (isInstalledApp()) { updateInstallButton(); return; }
    if (!deferredInstall) { showInstallHelp(); return; }
    var promptEvent = deferredInstall;
    deferredInstall = null;
    promptEvent.prompt();
    promptEvent.userChoice.then(function (choice) {
      if (choice && choice.outcome === 'accepted') {
        installBtn.hidden = true;
        installHelp.hidden = true;
      } else {
        updateInstallButton();
        showInstallHelp();
      }
    }).catch(showInstallHelp);
  });
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(function () {});
}
document.addEventListener('DOMContentLoaded', init);
