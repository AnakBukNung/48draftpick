/* JKT48 1v1 Spin Draft — Core Game Engine */
(() => {
  'use strict';

  const STORAGE_KEYS = {
    members: 'jkt48_draft_members_v2',
    categories: 'jkt48_draft_categories_v2',
    muted: 'jkt48_draft_muted_v1',
  };

  const MAX_SKIPS_PER_PLAYER = 1;

  // ==================== AUDIO SYNTH ====================
  const Sound = {
    ctx: null,
    muted: localStorage.getItem(STORAGE_KEYS.muted) === 'true',

    ensureCtx() {
      if (!this.ctx) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (AudioCtx) this.ctx = new AudioCtx();
      }
      if (this.ctx && this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
    },

    beep(freq = 520, duration = 0.06, type = 'triangle', volume = 0.08, delay = 0) {
      if (this.muted) return;
      this.ensureCtx();
      if (!this.ctx) return;

      const t = this.ctx.currentTime + delay;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();

      osc.type = type;
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(volume, t + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + duration);

      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(t);
      osc.stop(t + duration + 0.02);
    },

    tick(pitch = 680) {
      this.beep(pitch, 0.035, 'square', 0.025);
    },

    reveal() {
      this.beep(523.25, 0.14, 'triangle', 0.08, 0);
      this.beep(659.25, 0.16, 'triangle', 0.08, 0.07);
      this.beep(783.99, 0.22, 'triangle', 0.09, 0.14);
      this.beep(1046.5, 0.34, 'sine', 0.09, 0.21);
    },

    place() {
      this.beep(420, 0.09, 'sine', 0.09, 0);
      this.beep(680, 0.13, 'triangle', 0.08, 0.05);
    },

    vote() {
      this.beep(587.33, 0.12, 'triangle', 0.09, 0);
      this.beep(880, 0.18, 'sine', 0.09, 0.07);
    },

    fanfare() {
      const notes = [523.25, 659.25, 783.99, 1046.5, 783.99, 1046.5];
      notes.forEach((n, i) => {
        this.beep(n, i === notes.length - 1 ? 0.55 : 0.15, 'triangle', 0.09, i * 0.1);
      });
    },
  };

  const BGM = {
    el: document.getElementById('bgmAudio'),
    volume: 0.28,
    unlocked: false,

    applyMute() {
      if (!this.el) return;
      this.el.volume = this.volume;
      this.el.muted = Sound.muted;
    },

    async play() {
      if (!this.el || Sound.muted) return;
      this.applyMute();
      try {
        await this.el.play();
        this.unlocked = true;
      } catch (_) {
        // Diblokir browser; akan dipicu saat interaksi pertama
      }
    },

    toggleMute() {
      this.applyMute();
      if (!Sound.muted) {
        this.play();
      }
    },
  };

  // ==================== STATE ====================
  const state = {
    mode: 'pvp', // 'pvp' | 'cpu' | 'solo'
    members: loadMembers(),
    categories: loadCategories(),
    selectedTeams: new Set(Object.keys(DEFAULT_TEAMS)),
    noDuplicate: true,
    p1Name: 'Player 1',
    p2Name: 'Player 2',
    swapFirstPlayer: false,

    // Active game state
    activeScreen: 'setup',
    draftCategories: [],
    turnOrder: [], // array of 'p1' | 'p2'
    turnIndex: 0,
    picks: { p1: {}, p2: {} }, // catId -> member
    skipsLeft: { p1: MAX_SKIPS_PER_PLAYER, p2: MAX_SKIPS_PER_PLAYER },
    usedIds: new Set(),
    skippedIds: new Set(),
    currentMember: null,
    isSpinning: false,
    history: [], // undo stack
    mobileActiveBoard: 'p1',

    // Battle state
    battleIndex: 0,
    battleWinners: {}, // catId -> 'p1' | 'p2' | 'tie'

    // Modal state
    pendingNewPhoto: null,
    replacingMemberId: null,
  };

  // ==================== HELPERS ====================
  function loadMembers() {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.members);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch (_) {}
    return DEFAULT_MEMBERS.map((m) => ({ ...m }));
  }

  function saveMembers() {
    try {
      localStorage.setItem(STORAGE_KEYS.members, JSON.stringify(state.members));
    } catch (_) {
      showToast('Penyimpanan browser penuh (mungkin karena ukuran foto terlalu besar).');
    }
  }

  function loadCategories() {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.categories);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length >= 2) return parsed;
      }
    } catch (_) {}
    return DEFAULT_CATEGORIES.map((c) => ({ ...c }));
  }

  function saveCategories() {
    try {
      localStorage.setItem(STORAGE_KEYS.categories, JSON.stringify(state.categories));
    } catch (_) {}
  }

  function getTeam(teamId) {
    return DEFAULT_TEAMS[teamId] || {
      id: teamId,
      label: 'Custom',
      short: 'CUSTOM',
      color: '#ff3b8d',
      glow: 'rgba(255,59,141,0.35)',
      symbol: '★',
    };
  }

  function getInitials(name) {
    const parts = (name || '?').trim().split(/\s+/);
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  // Safe image error handler: retry once with jitter delay, then show initials cleanly
  window.__handleMemberImgError = function (img, initials) {
    if (!img || !img.parentNode) return;
    if (!img.dataset.retried) {
      img.dataset.retried = '1';
      const origSrc = img.dataset.origSrc || img.getAttribute('src');
      if (origSrc) {
        img.dataset.origSrc = origSrc;
        const delay = 250 + Math.floor(Math.random() * 750);
        setTimeout(() => {
          if (img.isConnected) {
            img.src = origSrc;
          }
        }, delay);
        return;
      }
    }
    const parent = img.parentNode;
    if (parent) parent.textContent = initials;
  };

  function avatarInnerHtml(member, eager = false, deferred = false) {
    const initials = escapeHtml(getInitials(member.name));
    if (member.photo) {
      const loadingAttr = eager ? 'eager' : 'lazy';
      const safeUrl = escapeHtml(member.photo);
      const safeInit = initials.replace(/'/g, "\\'");
      if (deferred) {
        return `<span class="avatar-init">${initials}</span><img data-src="${safeUrl}" alt="${escapeHtml(member.name)}" referrerpolicy="no-referrer" style="opacity:0;position:absolute;inset:0;width:100%;height:100%;object-fit:cover;object-position:center top;transition:opacity 0.2s ease;" onload="this.style.opacity='1';" onerror="this.remove();" />`;
      }
      return `<img src="${safeUrl}" alt="${escapeHtml(member.name)}" referrerpolicy="no-referrer" loading="${loadingAttr}" onerror="window.__handleMemberImgError(this, '${safeInit}')" />`;
    }
    return initials;
  }

  function getFilteredPool() {
    return state.members.filter((m) => state.selectedTeams.has(m.team));
  }

  function getAvailableSpinPool(forPlayer) {
    const base = getFilteredPool();
    if (state.noDuplicate || state.mode === 'solo') {
      const avail = base.filter((m) => !state.usedIds.has(m.id) && !state.skippedIds.has(m.id));
      if (avail.length > 0) return avail;
      const fallback = base.filter((m) => !state.usedIds.has(m.id));
      return fallback.length > 0 ? fallback : base;
    }
    // Allow duplicate across players, avoid duplicate inside same player's board & skipped members
    const ownIds = new Set(Object.values(state.picks[forPlayer]).map((m) => m.id));
    const avail = base.filter((m) => !ownIds.has(m.id) && !state.skippedIds.has(m.id));
    if (avail.length > 0) return avail;
    const fallback = base.filter((m) => !ownIds.has(m.id));
    return fallback.length > 0 ? fallback : base;
  }

  function showToast(msg) {
    const wrap = document.getElementById('toastContainer');
    const el = document.createElement('div');
    el.className = 'toast';
    el.textContent = msg;
    wrap.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transform = 'translateY(8px)';
      el.style.transition = 'all 0.25s ease';
      setTimeout(() => el.remove(), 260);
    }, 2800);
  }

  function switchScreen(name) {
    state.activeScreen = name;
    document.querySelectorAll('.screen').forEach((s) => s.classList.remove('active'));
    document.getElementById(`${name}Screen`).classList.add('active');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function currentTurnPlayer() {
    return state.turnOrder[state.turnIndex] || 'p1';
  }

  function getPlayerName(key) {
    return key === 'p1' ? state.p1Name : state.p2Name;
  }

  // ==================== DOM CACHE ====================
  const dom = {
    topMemberCount: document.getElementById('topMemberCount'),
    muteBtn: document.getElementById('muteBtn'),
    muteIcon: document.getElementById('muteIcon'),
    brandHomeBtn: document.getElementById('brandHomeBtn'),

    // Setup
    modeTabs: document.querySelectorAll('.mode-tab'),
    p1NameInput: document.getElementById('p1NameInput'),
    p2NameInput: document.getElementById('p2NameInput'),
    p2Field: document.getElementById('p2Field'),
    noDuplicateToggle: document.getElementById('noDuplicateToggle'),
    categoryChips: document.getElementById('categoryChips'),
    presetBtns: document.querySelectorAll('[data-preset]'),
    addCategoryForm: document.getElementById('addCategoryForm'),
    newCatEmoji: document.getElementById('newCatEmoji'),
    newCatName: document.getElementById('newCatName'),
    teamFilters: document.getElementById('teamFilters'),
    activePoolCount: document.getElementById('activePoolCount'),
    setupValidationMsg: document.getElementById('setupValidationMsg'),
    startGameBtn: document.getElementById('startGameBtn'),

    // Draft
    turnBanner: document.getElementById('turnBanner'),
    turnRoundText: document.getElementById('turnRoundText'),
    turnPlayerText: document.getElementById('turnPlayerText'),
    draftPoolLeft: document.getElementById('draftPoolLeft'),
    undoDraftBtn: document.getElementById('undoDraftBtn'),
    abortToSetupBtn: document.getElementById('abortToSetupBtn'),
    mobileBoardTabs: document.getElementById('mobileBoardTabs'),
    mTabP1: document.getElementById('mTabP1'),
    mTabP2: document.getElementById('mTabP2'),
    arenaLayout: document.getElementById('arenaLayout'),
    boardColP1: document.getElementById('boardColP1'),
    boardColP2: document.getElementById('boardColP2'),
    boardP1Name: document.getElementById('boardP1Name'),
    boardP2Name: document.getElementById('boardP2Name'),
    boardP2Badge: document.getElementById('boardP2Badge'),
    p1FilledCount: document.getElementById('p1FilledCount'),
    p2FilledCount: document.getElementById('p2FilledCount'),
    p1SkipBadge: document.getElementById('p1SkipBadge'),
    p2SkipBadge: document.getElementById('p2SkipBadge'),
    p1Slots: document.getElementById('p1Slots'),
    p2Slots: document.getElementById('p2Slots'),
    stageStatusText: document.getElementById('stageStatusText'),
    rouletteTrack: document.getElementById('rouletteTrack'),
    rouletteIdle: document.getElementById('rouletteIdle'),
    spotlightCard: document.getElementById('spotlightCard'),
    spotlightAvatar: document.getElementById('spotlightAvatar'),
    spotlightTeam: document.getElementById('spotlightTeam'),
    spotlightName: document.getElementById('spotlightName'),
    spotlightFullName: document.getElementById('spotlightFullName'),
    spinBtn: document.getElementById('spinBtn'),
    spinBtnLabel: document.getElementById('spinBtnLabel'),
    skipBtn: document.getElementById('skipBtn'),
    skipBtnLabel: document.getElementById('skipBtnLabel'),

    // Battle
    battleP1Name: document.getElementById('battleP1Name'),
    battleP2Name: document.getElementById('battleP2Name'),
    battleP2Badge: document.getElementById('battleP2Badge'),
    battleP1Score: document.getElementById('battleP1Score'),
    battleP2Score: document.getElementById('battleP2Score'),
    battleProgressText: document.getElementById('battleProgressText'),
    battleCatEmoji: document.getElementById('battleCatEmoji'),
    battleCatName: document.getElementById('battleCatName'),
    battleCatHint: document.getElementById('battleCatHint'),
    contenderP1: document.getElementById('contenderP1'),
    contenderP2: document.getElementById('contenderP2'),
    contenderP1Owner: document.getElementById('contenderP1Owner'),
    contenderP2Owner: document.getElementById('contenderP2Owner'),
    contenderP1Avatar: document.getElementById('contenderP1Avatar'),
    contenderP2Avatar: document.getElementById('contenderP2Avatar'),
    contenderP1Name: document.getElementById('contenderP1Name'),
    contenderP2Name: document.getElementById('contenderP2Name'),
    contenderP1Full: document.getElementById('contenderP1Full'),
    contenderP2Full: document.getElementById('contenderP2Full'),
    contenderP1Team: document.getElementById('contenderP1Team'),
    contenderP2Team: document.getElementById('contenderP2Team'),
    battleTieBtn: document.getElementById('battleTieBtn'),
    battleRoundDots: document.getElementById('battleRoundDots'),
    battlePrevBtn: document.getElementById('battlePrevBtn'),
    battleAutoBtn: document.getElementById('battleAutoBtn'),

    // Result
    resultCrown: document.getElementById('resultCrown'),
    resultSubtitle: document.getElementById('resultSubtitle'),
    resultWinnerName: document.getElementById('resultWinnerName'),
    finalScorePill: document.getElementById('finalScorePill'),
    downloadCardBtn: document.getElementById('downloadCardBtn'),
    playAgainBtn: document.getElementById('playAgainBtn'),
    rematchSwapBtn: document.getElementById('rematchSwapBtn'),
    backHomeBtn: document.getElementById('backHomeBtn'),
    summaryHeading: document.getElementById('summaryHeading'),
    resultSummaryList: document.getElementById('resultSummaryList'),

    // Members modal
    openMembersBtn: document.getElementById('openMembersBtn'),
    membersModal: document.getElementById('membersModal'),
    closeMembersModal: document.getElementById('closeMembersModal'),
    addMemberForm: document.getElementById('addMemberForm'),
    newMemNick: document.getElementById('newMemNick'),
    newMemFull: document.getElementById('newMemFull'),
    newMemTeam: document.getElementById('newMemTeam'),
    newMemPhoto: document.getElementById('newMemPhoto'),
    newMemPhotoLabel: document.getElementById('newMemPhotoLabel'),
    memberSearchInput: document.getElementById('memberSearchInput'),
    memberFilterTeam: document.getElementById('memberFilterTeam'),
    resetMembersBtn: document.getElementById('resetMembersBtn'),
    membersModalList: document.getElementById('membersModalList'),
    replacePhotoInput: document.getElementById('replacePhotoInput'),
  };

  // ==================== SETUP RENDER ====================
  function renderSetup() {
    dom.topMemberCount.textContent = state.members.length;
    dom.muteIcon.textContent = Sound.muted ? '🔇' : '🔊';

    // Mode visibility
    dom.p2Field.style.display = state.mode === 'solo' ? 'none' : 'flex';
    if (state.mode === 'cpu') {
      dom.p2NameInput.value = 'CPU Bot';
      dom.p2NameInput.disabled = true;
    } else {
      dom.p2NameInput.disabled = false;
      if (dom.p2NameInput.value === 'CPU Bot') dom.p2NameInput.value = 'Player 2';
    }

    // Categories chips
    dom.categoryChips.innerHTML = '';
    state.categories.forEach((cat) => {
      const chip = document.createElement('div');
      chip.className = 'cat-chip';
      chip.innerHTML = `
        <span>${escapeHtml(cat.emoji)} ${escapeHtml(cat.name)}</span>
        <button type="button" title="Hapus ${escapeHtml(cat.name)}" data-remove-cat="${escapeHtml(cat.id)}">✕</button>
      `;
      dom.categoryChips.appendChild(chip);
    });

    // Team filter pills
    dom.teamFilters.innerHTML = '';
    Object.values(DEFAULT_TEAMS).forEach((team) => {
      const count = state.members.filter((m) => m.team === team.id).length;
      const pill = document.createElement('button');
      pill.type = 'button';
      pill.className = `team-pill ${state.selectedTeams.has(team.id) ? 'active' : ''}`;
      pill.style.setProperty('--tc', team.color);
      pill.dataset.team = team.id;
      pill.innerHTML = `
        <span class="team-dot"></span>
        <span>${team.symbol} ${escapeHtml(team.label)}</span>
        <span class="team-count">${count}</span>
      `;
      dom.teamFilters.appendChild(pill);
    });

    updateValidation();
  }

  function updateValidation() {
    const poolSize = getFilteredPool().length;
    dom.activePoolCount.textContent = poolSize;

    const needed = state.mode === 'solo'
      ? state.categories.length + MAX_SKIPS_PER_PLAYER
      : (state.noDuplicate ? state.categories.length * 2 + MAX_SKIPS_PER_PLAYER * 2 : state.categories.length + MAX_SKIPS_PER_PLAYER);

    let msg = '';
    let valid = true;

    if (state.categories.length < 2) {
      msg = 'Minimal pilih 2 kategori untuk mulai bermain.';
      valid = false;
    } else if (poolSize < needed) {
      msg = `Pool kurang! Butuh minimal ${needed} member aktif (saat ini ${poolSize}). Aktifkan lebih banyak tim atau kurangi kategori.`;
      valid = false;
    }

    dom.setupValidationMsg.textContent = msg;
    dom.startGameBtn.disabled = !valid;
  }

  // ==================== START GAME ====================
  function startNewGame(swapFirst = false) {
    state.p1Name = (dom.p1NameInput.value.trim() || 'Player 1').slice(0, 18);
    state.p2Name = state.mode === 'cpu'
      ? 'CPU Bot'
      : (dom.p2NameInput.value.trim() || 'Player 2').slice(0, 18);
    state.noDuplicate = dom.noDuplicateToggle.checked;
    state.draftCategories = state.categories.map((c) => ({ ...c }));
    state.swapFirstPlayer = swapFirst;

    // Build alternating turn order
    state.turnOrder = [];
    if (state.mode === 'solo') {
      for (let i = 0; i < state.draftCategories.length; i++) state.turnOrder.push('p1');
    } else {
      const first = swapFirst ? 'p2' : 'p1';
      const second = first === 'p1' ? 'p2' : 'p1';
      for (let i = 0; i < state.draftCategories.length; i++) {
        state.turnOrder.push(first, second);
      }
    }

    state.turnIndex = 0;
    state.picks = { p1: {}, p2: {} };
    state.skipsLeft = { p1: MAX_SKIPS_PER_PLAYER, p2: MAX_SKIPS_PER_PLAYER };
    state.usedIds = new Set();
    state.skippedIds = new Set();
    state.currentMember = null;
    state.isSpinning = false;
    state.history = [];
    state.battleIndex = 0;
    state.battleWinners = {};
    state.mobileActiveBoard = state.turnOrder[0];

    // Setup arena visuals
    dom.arenaLayout.classList.toggle('solo-mode', state.mode === 'solo');
    dom.boardColP2.style.display = state.mode === 'solo' ? 'none' : '';
    dom.mobileBoardTabs.style.display = state.mode === 'solo' ? 'none' : '';
    dom.boardP1Name.textContent = state.p1Name;
    dom.boardP2Name.textContent = state.p2Name;
    dom.boardP2Badge.textContent = state.mode === 'cpu' ? 'CPU' : 'P2';
    dom.mTabP1.textContent = state.p1Name;
    dom.mTabP2.textContent = state.p2Name;

    // Reset roulette visuals
    dom.rouletteTrack.style.transition = 'none';
    dom.rouletteTrack.style.transform = 'translateX(0px)';
    dom.rouletteTrack.innerHTML = '';
    dom.rouletteIdle.hidden = false;
    dom.spotlightCard.hidden = true;

    renderDraft();
    switchScreen('draft');
  }

  // ==================== DRAFT RENDER ====================
  function renderDraft() {
    const turn = currentTurnPlayer();
    const totalTurns = state.turnOrder.length;
    const isCpuTurn = state.mode === 'cpu' && turn === 'p2';

    dom.turnBanner.classList.toggle('p2', turn === 'p2');
    dom.turnRoundText.textContent = `Ronde ${Math.min(state.turnIndex + 1, totalTurns)} dari ${totalTurns}`;
    dom.turnPlayerText.textContent = state.mode === 'solo'
      ? `Draft Lineup: ${state.p1Name}`
      : `Giliran ${getPlayerName(turn)}`;

    const poolLeft = getAvailableSpinPool(turn).length;
    dom.draftPoolLeft.textContent = poolLeft;

    dom.boardColP1.classList.toggle('active-turn', turn === 'p1');
    dom.boardColP2.classList.toggle('active-turn', turn === 'p2');
    dom.boardColP1.classList.toggle('mobile-visible', state.mobileActiveBoard === 'p1');
    dom.boardColP2.classList.toggle('mobile-visible', state.mobileActiveBoard === 'p2');
    dom.mTabP1.classList.toggle('active', state.mobileActiveBoard === 'p1');
    dom.mTabP2.classList.toggle('active', state.mobileActiveBoard === 'p2');

    dom.p1FilledCount.textContent = `${Object.keys(state.picks.p1).length}/${state.draftCategories.length}`;
    dom.p2FilledCount.textContent = `${Object.keys(state.picks.p2).length}/${state.draftCategories.length}`;
    dom.p1SkipBadge.textContent = `⏭ Skip ${state.skipsLeft.p1}/${MAX_SKIPS_PER_PLAYER}`;
    dom.p1SkipBadge.classList.toggle('used', state.skipsLeft.p1 <= 0);
    dom.p2SkipBadge.textContent = `⏭ Skip ${state.skipsLeft.p2}/${MAX_SKIPS_PER_PLAYER}`;
    dom.p2SkipBadge.classList.toggle('used', state.skipsLeft.p2 <= 0);

    dom.undoDraftBtn.disabled = state.history.length === 0 || state.isSpinning || isCpuTurn;

    renderBoardSlots('p1', dom.p1Slots, turn === 'p1' && !!state.currentMember && !state.isSpinning && !isCpuTurn);
    if (state.mode !== 'solo') {
      renderBoardSlots('p2', dom.p2Slots, turn === 'p2' && !!state.currentMember && !state.isSpinning && !isCpuTurn);
    }

    // Spin stage controls
    const hasMember = !!state.currentMember;
    dom.spinBtn.disabled = state.isSpinning || hasMember || isCpuTurn;
    dom.spinBtnLabel.textContent = state.isSpinning
      ? 'MENGACAK...'
      : isCpuTurn
        ? 'GILIRAN CPU...'
        : hasMember
          ? 'PILIH KATEGORI DULU'
          : 'SPIN MEMBER';

    const showSkip = hasMember && !state.isSpinning && !isCpuTurn;
    dom.skipBtn.hidden = !showSkip;
    if (showSkip) {
      const left = state.skipsLeft[turn];
      dom.skipBtn.disabled = left <= 0;
      dom.skipBtnLabel.textContent = left > 0
        ? `SKIP (${left}/${MAX_SKIPS_PER_PLAYER})`
        : `SKIP HABIS (0/${MAX_SKIPS_PER_PLAYER})`;
    }

    if (state.isSpinning) {
      dom.stageStatusText.innerHTML = `Mengacak member untuk <strong>${escapeHtml(getPlayerName(turn))}</strong>...`;
    } else if (hasMember) {
      dom.stageStatusText.innerHTML = `<strong>${escapeHtml(getPlayerName(turn))}</strong> mendapat <strong>${escapeHtml(state.currentMember.name)}</strong>! Letakkan di kategori:`;
    } else if (isCpuTurn) {
      dom.stageStatusText.innerHTML = `<strong>CPU Bot</strong> sedang bersiap memutar roulette...`;
    } else {
      dom.stageStatusText.innerHTML = `Giliran <strong>${escapeHtml(getPlayerName(turn))}</strong> — tekan <strong>SPIN</strong>!`;
    }

    if (hasMember) {
      const t = getTeam(state.currentMember.team);
      dom.spotlightCard.style.setProperty('--tc', t.color);
      dom.spotlightAvatar.innerHTML = avatarInnerHtml(state.currentMember, true);
      dom.spotlightTeam.textContent = `${t.symbol} ${t.label}`;
      dom.spotlightName.textContent = state.currentMember.name;
      dom.spotlightFullName.textContent = state.currentMember.fullName || '';
      dom.spotlightCard.hidden = false;
      dom.spotlightCard.draggable = !isCpuTurn;
    } else {
      dom.spotlightCard.hidden = true;
    }
  }

  function renderBoardSlots(owner, container, canAssign) {
    container.innerHTML = '';
    state.draftCategories.forEach((cat) => {
      const picked = state.picks[owner][cat.id];
      const slot = document.createElement('button');
      slot.type = 'button';
      slot.dataset.owner = owner;
      slot.dataset.catId = cat.id;

      if (picked) {
        const team = getTeam(picked.team);
        slot.className = 'cat-slot filled';
        slot.style.setProperty('--mc', team.color);
        slot.disabled = true;
        slot.innerHTML = `
          <div class="slot-left">
            <span class="slot-emoji">${escapeHtml(cat.emoji)}</span>
            <div class="slot-meta">
              <span class="slot-title">${escapeHtml(cat.name)}</span>
            </div>
          </div>
          <div class="slot-member-wrap">
            <div style="text-align:right;min-width:0;">
              <span class="slot-member-name">${escapeHtml(picked.name)}</span>
              <span class="slot-member-team">${escapeHtml(team.short)}</span>
            </div>
            <div class="mini-avatar">${avatarInnerHtml(picked)}</div>
          </div>
        `;
      } else {
        slot.className = `cat-slot ${canAssign ? 'assignable' : ''}`;
        slot.disabled = !canAssign;
        slot.innerHTML = `
          <div class="slot-left">
            <span class="slot-emoji">${escapeHtml(cat.emoji)}</span>
            <div class="slot-meta">
              <span class="slot-title">${escapeHtml(cat.name)}</span>
              <span class="slot-placeholder">${cat.hint ? escapeHtml(cat.hint) : 'Slot kosong'}</span>
            </div>
          </div>
          ${canAssign ? '<span class="slot-assign-badge">+ Taruh</span>' : ''}
        `;

        if (canAssign) {
          slot.addEventListener('click', () => assignCurrentMember(owner, cat.id));
          slot.addEventListener('dragover', (e) => {
            e.preventDefault();
            slot.classList.add('drag-over');
          });
          slot.addEventListener('dragleave', () => slot.classList.remove('drag-over'));
          slot.addEventListener('drop', (e) => {
            e.preventDefault();
            slot.classList.remove('drag-over');
            assignCurrentMember(owner, cat.id);
          });
        }
      }

      container.appendChild(slot);
    });
  }

  // ==================== ROULETTE SPIN ====================
  function spinRoulette(isSkip = false) {
    if (state.isSpinning) return;
    const turn = currentTurnPlayer();

    if (isSkip) {
      if (state.skipsLeft[turn] <= 0) {
        showToast('Jatah Skip kamu sudah habis! Setiap pemain hanya boleh skip 1x.');
        return;
      }
      if (!state.currentMember) return;
      const skippedMember = state.currentMember;
      state.skipsLeft[turn] -= 1;
      state.skippedIds.add(skippedMember.id);
      state.currentMember = null;
      showToast(`${skippedMember.name} di-skip! Jatah skip ${getPlayerName(turn)} sekarang 0/${MAX_SKIPS_PER_PLAYER}.`);
    }

    const pool = getAvailableSpinPool(turn);
    if (pool.length === 0) {
      showToast('Tidak ada member tersisa di pool!');
      return;
    }

    state.isSpinning = true;
    state.mobileActiveBoard = turn;
    dom.rouletteIdle.hidden = true;
    dom.spotlightCard.hidden = true;
    renderDraft();

    // Pick winner uniformly at random
    const winner = pool[Math.floor(Math.random() * pool.length)];

    // Build visual reel track
    const TOTAL_ITEMS = 38;
    const WIN_INDEX = 31;
    const ITEM_W = 122;
    const GAP = 12;
    const STEP = ITEM_W + GAP;

    const reelItems = [];
    for (let i = 0; i < TOTAL_ITEMS; i++) {
      if (i === WIN_INDEX) {
        reelItems.push(winner);
      } else {
        const rand = pool[Math.floor(Math.random() * pool.length)];
        reelItems.push(rand);
      }
    }

    dom.rouletteTrack.innerHTML = reelItems
      .map((m, idx) => {
        const t = getTeam(m.team);
        return `
          <div class="reel-item" data-idx="${idx}" style="--tc:${t.color}">
            <div class="reel-avatar">${avatarInnerHtml(m, true)}</div>
            <div class="reel-name">${escapeHtml(m.name)}</div>
            <div class="reel-team">${escapeHtml(t.short)}</div>
          </div>
        `;
      })
      .join('');

    // Reset track position cleanly
    dom.rouletteTrack.style.transition = 'none';
    dom.rouletteTrack.style.transform = 'translateX(0px)';

    // Force reflow before animating
    void dom.rouletteTrack.offsetWidth;

    const viewportW = dom.rouletteTrack.parentElement.clientWidth;
    const paddingLeft = 16;
    const jitter = (Math.random() - 0.5) * 26;
    const targetOffset = paddingLeft + WIN_INDEX * STEP + ITEM_W / 2 - viewportW / 2 + jitter;

    const duration = isSkip ? 3500 : 5000;

    // Schedule tick sounds matching ease-out deceleration
    const tickTimes = [];
    for (let p = 0.05; p < 0.94; p += 0.045) {
      // approximate inverse easing time
      const t = 1 - Math.pow(1 - p, 0.34);
      tickTimes.push(Math.round(t * duration));
    }
    const uniqueTicks = [...new Set(tickTimes)].filter((t) => t > 0 && t < duration - 60);
    uniqueTicks.forEach((ms, i) => {
      setTimeout(() => {
        if (state.isSpinning) Sound.tick(580 + (i % 3) * 70);
      }, ms);
    });

    requestAnimationFrame(() => {
      dom.rouletteTrack.style.transition = `transform ${duration}ms cubic-bezier(0.11, 0.85, 0.14, 1)`;
      dom.rouletteTrack.style.transform = `translateX(${-Math.max(0, targetOffset)}px)`;
    });

    setTimeout(() => {
      const winnerTile = dom.rouletteTrack.querySelector(`[data-idx="${WIN_INDEX}"]`);
      if (winnerTile) winnerTile.classList.add('winner-tile');

      state.isSpinning = false;
      state.currentMember = winner;
      Sound.reveal();
      renderDraft();

      // If CPU turn, auto-assign after brief pause
      if (state.mode === 'cpu' && turn === 'p2') {
        setTimeout(() => {
          const emptyCats = state.draftCategories.filter((c) => !state.picks.p2[c.id]);
          if (emptyCats.length > 0 && state.currentMember) {
            const pickCat = emptyCats[Math.floor(Math.random() * emptyCats.length)];
            assignCurrentMember('p2', pickCat.id);
          }
        }, 1100);
      }
    }, duration + 60);
  }

  function assignCurrentMember(owner, catId) {
    if (!state.currentMember || state.isSpinning) return;
    if (owner !== currentTurnPlayer()) return;
    if (state.picks[owner][catId]) return;

    const placed = state.currentMember;
    state.history.push({
      owner,
      catId,
      member: placed,
      turnIndex: state.turnIndex,
      addedToUsed: !state.usedIds.has(placed.id),
    });

    state.picks[owner][catId] = placed;
    state.usedIds.add(placed.id);
    state.currentMember = null;
    state.turnIndex += 1;
    Sound.place();

    if (state.turnIndex >= state.turnOrder.length) {
      renderDraft();
      setTimeout(() => {
        if (state.mode === 'solo') {
          showSoloResult();
        } else {
          startBattlePhase();
        }
      }, 450);
      return;
    }

    const nextTurn = currentTurnPlayer();
    state.mobileActiveBoard = nextTurn;
    renderDraft();

    // Animate newly placed slot pop
    const slotEl = document.querySelector(`.cat-slot[data-owner="${owner}"][data-cat-id="${catId}"]`);
    if (slotEl) slotEl.classList.add('slot-pop');

    // Auto-spin if CPU turn
    if (state.mode === 'cpu' && nextTurn === 'p2') {
      setTimeout(() => {
        if (state.activeScreen === 'draft' && currentTurnPlayer() === 'p2' && !state.isSpinning) {
          spinRoulette(false);
        }
      }, 850);
    }
  }

  function undoLastPlacement() {
    if (state.history.length === 0 || state.isSpinning) return;
    let last = state.history.pop();
    delete state.picks[last.owner][last.catId];
    if (last.addedToUsed) state.usedIds.delete(last.member.id);

    // In CPU mode, also revert CPU's automatic reply so the user stays on their own turn
    if (state.mode === 'cpu' && last.owner === 'p2' && state.history.length > 0) {
      last = state.history.pop();
      delete state.picks[last.owner][last.catId];
      if (last.addedToUsed) state.usedIds.delete(last.member.id);
    }

    state.turnIndex = last.turnIndex;
    state.currentMember = last.member;
    state.mobileActiveBoard = last.owner;
    Sound.tick(420);
    renderDraft();
  }

  // ==================== BATTLE SHOWDOWN ====================
  function startBattlePhase() {
    state.battleIndex = 0;
    state.battleWinners = {};
    dom.battleP1Name.textContent = state.p1Name;
    dom.battleP2Name.textContent = state.p2Name;
    dom.battleP2Badge.textContent = state.mode === 'cpu' ? 'CPU' : 'P2';
    dom.contenderP1Owner.textContent = state.p1Name;
    dom.contenderP2Owner.textContent = state.p2Name;
    renderBattle();
    switchScreen('battle');
    Sound.reveal();
  }

  function computeScores() {
    let p1 = 0;
    let p2 = 0;
    Object.values(state.battleWinners).forEach((w) => {
      if (w === 'p1') p1 += 1;
      else if (w === 'p2') p2 += 1;
    });
    return { p1, p2 };
  }

  function renderBattle() {
    const cat = state.draftCategories[state.battleIndex];
    const m1 = state.picks.p1[cat.id];
    const m2 = state.picks.p2[cat.id];
    const t1 = getTeam(m1.team);
    const t2 = getTeam(m2.team);
    const scores = computeScores();
    const chosen = state.battleWinners[cat.id];

    dom.battleP1Score.textContent = scores.p1;
    dom.battleP2Score.textContent = scores.p2;
    dom.battleProgressText.textContent = `Match ${state.battleIndex + 1} / ${state.draftCategories.length}`;

    dom.battleCatEmoji.textContent = cat.emoji;
    dom.battleCatName.textContent = cat.name;
    dom.battleCatHint.textContent = cat.hint || 'Pilih siapa yang lebih unggul di kategori ini!';

    dom.contenderP1.style.setProperty('--tc', t1.color);
    dom.contenderP1Avatar.innerHTML = avatarInnerHtml(m1, true);
    dom.contenderP1Name.textContent = m1.name;
    dom.contenderP1Full.textContent = m1.fullName || '';
    dom.contenderP1Team.textContent = `${t1.symbol} ${t1.label}`;
    dom.contenderP1.classList.toggle('selected', chosen === 'p1');

    dom.contenderP2.style.setProperty('--tc', t2.color);
    dom.contenderP2Avatar.innerHTML = avatarInnerHtml(m2, true);
    dom.contenderP2Name.textContent = m2.name;
    dom.contenderP2Full.textContent = m2.fullName || '';
    dom.contenderP2Team.textContent = `${t2.symbol} ${t2.label}`;
    dom.contenderP2.classList.toggle('selected', chosen === 'p2');

    dom.battlePrevBtn.disabled = state.battleIndex === 0;

    // Round indicator dots
    dom.battleRoundDots.innerHTML = '';
    state.draftCategories.forEach((c, idx) => {
      const w = state.battleWinners[c.id];
      const dot = document.createElement('button');
      dot.type = 'button';
      dot.className = 'round-dot';
      if (idx === state.battleIndex) dot.classList.add('current');
      if (w === 'p1') dot.classList.add('win-p1');
      else if (w === 'p2') dot.classList.add('win-p2');
      else if (w === 'tie') dot.classList.add('win-tie');
      dot.textContent = `${c.emoji} ${c.name}`;
      dot.addEventListener('click', () => {
        state.battleIndex = idx;
        renderBattle();
      });
      dom.battleRoundDots.appendChild(dot);
    });
  }

  function castBattleVote(winner) {
    const cat = state.draftCategories[state.battleIndex];
    state.battleWinners[cat.id] = winner;
    Sound.vote();

    const nextEmpty = state.draftCategories.findIndex(
      (c, i) => i > state.battleIndex && !state.battleWinners[c.id]
    );
    const anyEmpty = state.draftCategories.findIndex((c) => !state.battleWinners[c.id]);

    if (nextEmpty !== -1) {
      state.battleIndex = nextEmpty;
      renderBattle();
    } else if (anyEmpty !== -1) {
      state.battleIndex = anyEmpty;
      renderBattle();
    } else {
      renderBattle();
      setTimeout(showDuelResult, 280);
    }
  }

  // ==================== RESULTS ====================
  function showSoloResult() {
    dom.resultCrown.textContent = '✨';
    dom.resultSubtitle.textContent = 'DREAM LINEUP SELESAI';
    dom.resultWinnerName.textContent = `Lineup ${state.p1Name}`;
    dom.finalScorePill.textContent = `${state.draftCategories.length} Kategori`;
    dom.summaryHeading.textContent = 'Daftar Pilihan Kamu';
    dom.rematchSwapBtn.hidden = true;

    dom.resultSummaryList.innerHTML = '';
    state.draftCategories.forEach((cat) => {
      const m = state.picks.p1[cat.id];
      const t = getTeam(m.team);
      const row = document.createElement('div');
      row.className = 'summary-row solo';
      row.innerHTML = `
        <div class="sum-cat" style="text-align:left;">${escapeHtml(cat.emoji)} ${escapeHtml(cat.name)}</div>
        <div class="sum-member">
          <div class="mini-avatar" style="--mc:${t.color}">${avatarInnerHtml(m)}</div>
          <div>
            <strong>${escapeHtml(m.name)}</strong>
            <small>${escapeHtml(m.fullName || t.label)} • ${escapeHtml(t.label)}</small>
          </div>
        </div>
      `;
      dom.resultSummaryList.appendChild(row);
    });

    switchScreen('result');
    Sound.fanfare();
    fireConfetti();
  }

  function showDuelResult() {
    const scores = computeScores();
    dom.rematchSwapBtn.hidden = false;
    dom.summaryHeading.textContent = 'Rekap Setiap Kategori';
    dom.finalScorePill.textContent = `${scores.p1} — ${scores.p2}`;

    if (scores.p1 > scores.p2) {
      dom.resultCrown.textContent = '👑';
      dom.resultSubtitle.textContent = 'PEMENANG DUEL 1 VS 1';
      dom.resultWinnerName.textContent = `${state.p1Name} Menang!`;
    } else if (scores.p2 > scores.p1) {
      dom.resultCrown.textContent = '👑';
      dom.resultSubtitle.textContent = 'PEMENANG DUEL 1 VS 1';
      dom.resultWinnerName.textContent = `${state.p2Name} Menang!`;
    } else {
      dom.resultCrown.textContent = '🤝';
      dom.resultSubtitle.textContent = 'HASIL AKHIR';
      dom.resultWinnerName.textContent = 'Skor Seri!';
    }

    dom.resultSummaryList.innerHTML = '';
    state.draftCategories.forEach((cat) => {
      const m1 = state.picks.p1[cat.id];
      const m2 = state.picks.p2[cat.id];
      const t1 = getTeam(m1.team);
      const t2 = getTeam(m2.team);
      const w = state.battleWinners[cat.id];

      const row = document.createElement('div');
      row.className = 'summary-row';
      row.innerHTML = `
        <div class="sum-member ${w === 'p1' ? 'is-winner' : ''}">
          <div class="mini-avatar" style="--mc:${t1.color}">${avatarInnerHtml(m1)}</div>
          <div>
            <strong>${escapeHtml(m1.name)}${w === 'p1' ? '<span class="sum-badge">WIN</span>' : ''}</strong>
            <small>${escapeHtml(state.p1Name)} • ${escapeHtml(t1.short)}</small>
          </div>
        </div>
        <div class="sum-cat">${escapeHtml(cat.emoji)} ${escapeHtml(cat.name)}${w === 'tie' ? '<br><small style="color:#ffd699;">SERI</small>' : ''}</div>
        <div class="sum-member right ${w === 'p2' ? 'is-winner' : ''}">
          <div>
            <strong>${w === 'p2' ? '<span class="sum-badge" style="margin-left:0;margin-right:6px;">WIN</span>' : ''}${escapeHtml(m2.name)}</strong>
            <small>${escapeHtml(state.p2Name)} • ${escapeHtml(t2.short)}</small>
          </div>
          <div class="mini-avatar" style="--mc:${t2.color}">${avatarInnerHtml(m2)}</div>
        </div>
      `;
      dom.resultSummaryList.appendChild(row);
    });

    switchScreen('result');
    Sound.fanfare();
    fireConfetti();
  }

  // ==================== SHARE CARD PNG EXPORT ====================
  function downloadShareCard() {
    const isSolo = state.mode === 'solo';
    const W = 1080;
    const rowH = 92;
    const headerH = isSolo ? 250 : 300;
    const footerH = 90;
    const H = headerH + state.draftCategories.length * rowH + footerH;

    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');

    // Background gradient
    const bg = ctx.createLinearGradient(0, 0, W, H);
    bg.addColorStop(0, '#0d071b');
    bg.addColorStop(0.5, '#170d2e');
    bg.addColorStop(1, '#090612');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    // Glows
    const g1 = ctx.createRadialGradient(180, 120, 20, 180, 120, 360);
    g1.addColorStop(0, 'rgba(255,59,141,0.32)');
    g1.addColorStop(1, 'transparent');
    ctx.fillStyle = g1;
    ctx.fillRect(0, 0, W, H);

    const g2 = ctx.createRadialGradient(900, 140, 20, 900, 140, 360);
    g2.addColorStop(0, 'rgba(0,212,255,0.25)');
    g2.addColorStop(1, 'transparent');
    ctx.fillStyle = g2;
    ctx.fillRect(0, 0, W, H);

    // Title
    ctx.textAlign = 'center';
    ctx.fillStyle = '#ff8ab9';
    ctx.font = 'bold 22px "Plus Jakarta Sans", sans-serif';
    ctx.fillText('JKT48 1v1 SPIN DRAFT • FAN-MADE', W / 2, 66);

    ctx.fillStyle = '#ffffff';
    ctx.font = '900 50px "Outfit", sans-serif';

    if (isSolo) {
      ctx.fillText(`Lineup ${state.p1Name}`, W / 2, 136);
      ctx.fillStyle = '#b5a9d1';
      ctx.font = '600 24px "Plus Jakarta Sans", sans-serif';
      ctx.fillText(`${state.draftCategories.length} Kategori Idol Pilihan`, W / 2, 184);
    } else {
      const scores = computeScores();
      const headline = scores.p1 > scores.p2
        ? `${state.p1Name} MENANG!`
        : scores.p2 > scores.p1
          ? `${state.p2Name} MENANG!`
          : 'HASIL SERI!';
      ctx.fillText(headline, W / 2, 134);

      ctx.fillStyle = '#ffd166';
      ctx.font = '900 44px "Outfit", sans-serif';
      ctx.fillText(`${scores.p1}  —  ${scores.p2}`, W / 2, 198);

      ctx.font = 'bold 24px "Plus Jakarta Sans", sans-serif';
      ctx.textAlign = 'left';
      ctx.fillStyle = '#ff5ea3';
      ctx.fillText(state.p1Name, 76, 260);
      ctx.textAlign = 'right';
      ctx.fillStyle = '#00d4ff';
      ctx.fillText(state.p2Name, W - 76, 260);
    }

    // Rows
    state.draftCategories.forEach((cat, idx) => {
      const y = headerH + idx * rowH;
      roundRect(ctx, 56, y, W - 112, rowH - 14, 18);
      ctx.fillStyle = 'rgba(255,255,255,0.06)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.12)';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      const midY = y + (rowH - 14) / 2 + 8;

      if (isSolo) {
        const m = state.picks.p1[cat.id];
        const t = getTeam(m.team);
        ctx.textAlign = 'left';
        ctx.fillStyle = '#b5a9d1';
        ctx.font = 'bold 24px "Plus Jakarta Sans", sans-serif';
        ctx.fillText(`${cat.emoji}  ${cat.name}`, 88, midY);

        ctx.textAlign = 'right';
        ctx.fillStyle = '#ffffff';
        ctx.font = '800 28px "Outfit", sans-serif';
        ctx.fillText(m.name, W - 88, midY - 6);
        ctx.fillStyle = t.color;
        ctx.font = 'bold 16px "Plus Jakarta Sans", sans-serif';
        ctx.fillText(t.label, W - 88, midY + 18);
      } else {
        const m1 = state.picks.p1[cat.id];
        const m2 = state.picks.p2[cat.id];
        const t1 = getTeam(m1.team);
        const t2 = getTeam(m2.team);
        const w = state.battleWinners[cat.id];

        ctx.textAlign = 'center';
        ctx.fillStyle = '#d4c9ee';
        ctx.font = 'bold 21px "Plus Jakarta Sans", sans-serif';
        ctx.fillText(`${cat.emoji} ${cat.name}`, W / 2, midY - 2);

        // Left
        ctx.textAlign = 'left';
        ctx.fillStyle = w === 'p1' ? '#ffd166' : '#ffffff';
        ctx.font = '800 26px "Outfit", sans-serif';
        ctx.fillText(`${m1.name}${w === 'p1' ? ' ★' : ''}`, 88, midY - 5);
        ctx.fillStyle = t1.color;
        ctx.font = 'bold 15px "Plus Jakarta Sans", sans-serif';
        ctx.fillText(t1.short, 88, midY + 17);

        // Right
        ctx.textAlign = 'right';
        ctx.fillStyle = w === 'p2' ? '#ffd166' : '#ffffff';
        ctx.font = '800 26px "Outfit", sans-serif';
        ctx.fillText(`${w === 'p2' ? '★ ' : ''}${m2.name}`, W - 88, midY - 5);
        ctx.fillStyle = t2.color;
        ctx.font = 'bold 15px "Plus Jakarta Sans", sans-serif';
        ctx.fillText(t2.short, W - 88, midY + 17);
      }
    });

    // Footer
    ctx.textAlign = 'center';
    ctx.fillStyle = '#7f729f';
    ctx.font = '600 18px "Plus Jakarta Sans", sans-serif';
    ctx.fillText('Dibuat dengan JKT48 1v1 Spin Draft • Proyek fan-made tidak resmi', W / 2, H - 36);

    const link = document.createElement('a');
    link.download = `jkt48-draft-${Date.now()}.png`;
    link.href = canvas.toDataURL('image/png');
    link.click();
    showToast('Kartu hasil berhasil didownload!');
  }

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  // ==================== CONFETTI ====================
  function fireConfetti() {
    const canvas = document.getElementById('confettiCanvas');
    const ctx = canvas.getContext('2d');
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;

    const colors = ['#ff3b8d', '#00d4ff', '#ff9f1c', '#ffd166', '#a855f7', '#2dd4bf'];
    const particles = Array.from({ length: 120 }, () => ({
      x: canvas.width * (0.2 + Math.random() * 0.6),
      y: canvas.height * 0.28,
      vx: (Math.random() - 0.5) * 14,
      vy: -6 - Math.random() * 11,
      size: 6 + Math.random() * 6,
      color: colors[Math.floor(Math.random() * colors.length)],
      rot: Math.random() * Math.PI,
      vr: (Math.random() - 0.5) * 0.25,
      life: 1,
    }));

    function frame() {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      let alive = 0;
      particles.forEach((p) => {
        p.x += p.vx;
        p.y += p.vy;
        p.vy += 0.34;
        p.rot += p.vr;
        p.life -= 0.0085;
        if (p.life > 0) {
          alive++;
          ctx.save();
          ctx.globalAlpha = Math.max(0, p.life);
          ctx.translate(p.x, p.y);
          ctx.rotate(p.rot);
          ctx.fillStyle = p.color;
          ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size * 0.65);
          ctx.restore();
        }
      });
      if (alive > 0) requestAnimationFrame(frame);
      else ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
    requestAnimationFrame(frame);
  }

  // ==================== MEMBERS MANAGER MODAL ====================
  let modalBatchTimer = null;

  function renderMembersModal() {
    if (modalBatchTimer) {
      clearTimeout(modalBatchTimer);
      modalBatchTimer = null;
    }

    const query = dom.memberSearchInput.value.trim().toLowerCase();
    const filterTeam = dom.memberFilterTeam.value;

    const list = state.members.filter((m) => {
      const matchTeam = filterTeam === 'all' || m.team === filterTeam;
      const matchQuery = !query
        || m.name.toLowerCase().includes(query)
        || (m.fullName || '').toLowerCase().includes(query);
      return matchTeam && matchQuery;
    });

    dom.membersModalList.innerHTML = '';
    list.forEach((m) => {
      const t = getTeam(m.team);
      const card = document.createElement('div');
      card.className = 'member-item-card';
      card.innerHTML = `
        <div class="member-item-left">
          <div class="mini-avatar" style="--mc:${t.color};position:relative;">${avatarInnerHtml(m, false, true)}</div>
          <div style="min-width:0;">
            <strong>${escapeHtml(m.name)}</strong>
            <small>${escapeHtml(m.fullName || t.label)} • ${escapeHtml(t.short)}</small>
          </div>
        </div>
        <div class="member-item-actions">
          <button type="button" class="tiny-btn" data-photo-mem="${escapeHtml(m.id)}" title="Upload/ganti foto">📷</button>
          <button type="button" class="tiny-btn" data-del-mem="${escapeHtml(m.id)}" title="Hapus member">✕</button>
        </div>
      `;
      dom.membersModalList.appendChild(card);
    });

    // Load images in gentle batches so CDN does not rate-limit bursts
    const deferredImgs = Array.from(dom.membersModalList.querySelectorAll('img[data-src]'));
    let cursor = 0;
    function loadNextBatch() {
      if (dom.membersModal.hidden) return;
      const batch = deferredImgs.slice(cursor, cursor + 4);
      cursor += 4;
      batch.forEach((img) => {
        if (img.isConnected && img.dataset.src) {
          img.src = img.dataset.src;
          img.removeAttribute('data-src');
        }
      });
      if (cursor < deferredImgs.length) {
        modalBatchTimer = setTimeout(loadNextBatch, 180);
      }
    }
    loadNextBatch();
  }

  function resizeImageToDataUrl(file, maxSize = 220) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = (e) => {
        const img = new Image();
        img.onload = () => {
          const scale = Math.min(maxSize / img.width, maxSize / img.height, 1);
          const cw = Math.round(img.width * scale);
          const ch = Math.round(img.height * scale);
          const canvas = document.createElement('canvas');
          canvas.width = cw;
          canvas.height = ch;
          canvas.getContext('2d').drawImage(img, 0, 0, cw, ch);
          resolve(canvas.toDataURL('image/jpeg', 0.82));
        };
        img.onerror = reject;
        img.src = e.target.result;
      };
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
  }

  // ==================== EVENT LISTENERS ====================
  dom.muteBtn.addEventListener('click', () => {
    Sound.muted = !Sound.muted;
    localStorage.setItem(STORAGE_KEYS.muted, String(Sound.muted));
    dom.muteIcon.textContent = Sound.muted ? '🔇' : '🔊';

    BGM.toggleMute();
  });

  dom.brandHomeBtn.addEventListener('click', () => {
    if (state.activeScreen === 'setup') return;
    renderSetup();
    switchScreen('setup');
  });

  dom.modeTabs.forEach((tab) => {
    tab.addEventListener('click', () => {
      dom.modeTabs.forEach((t) => t.classList.remove('active'));
      tab.classList.add('active');
      state.mode = tab.dataset.mode;
      renderSetup();
    });
  });

  dom.presetBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const preset = CATEGORY_PRESETS[btn.dataset.preset];
      if (!preset) return;
      dom.presetBtns.forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      state.categories = preset.map((c) => ({ ...c }));
      saveCategories();
      renderSetup();
    });
  });

  dom.categoryChips.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-remove-cat]');
    if (!btn) return;
    const id = btn.dataset.removeCat;
    state.categories = state.categories.filter((c) => c.id !== id);
    saveCategories();
    dom.presetBtns.forEach((b) => b.classList.remove('active'));
    renderSetup();
  });

  dom.addCategoryForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const name = dom.newCatName.value.trim();
    const emoji = dom.newCatEmoji.value.trim() || '⭐';
    if (!name) return;
    if (state.categories.length >= 10) {
      showToast('Maksimal 10 kategori per permainan.');
      return;
    }
    const id = `cat_${Date.now()}`;
    state.categories.push({ id, name: name.slice(0, 18), emoji, hint: 'Kategori custom' });
    dom.newCatName.value = '';
    saveCategories();
    dom.presetBtns.forEach((b) => b.classList.remove('active'));
    renderSetup();
  });

  dom.teamFilters.addEventListener('click', (e) => {
    const pill = e.target.closest('[data-team]');
    if (!pill) return;
    const teamId = pill.dataset.team;
    if (state.selectedTeams.has(teamId)) {
      if (state.selectedTeams.size === 1) {
        showToast('Minimal 1 tim harus dipilih.');
        return;
      }
      state.selectedTeams.delete(teamId);
    } else {
      state.selectedTeams.add(teamId);
    }
    renderSetup();
  });

  dom.noDuplicateToggle.addEventListener('change', () => {
    state.noDuplicate = dom.noDuplicateToggle.checked;
    updateValidation();
  });

  dom.startGameBtn.addEventListener('click', () => startNewGame(false));

  // Draft controls
  dom.spinBtn.addEventListener('click', () => spinRoulette(false));
  dom.skipBtn.addEventListener('click', () => spinRoulette(true));
  dom.undoDraftBtn.addEventListener('click', undoLastPlacement);
  dom.abortToSetupBtn.addEventListener('click', () => {
    renderSetup();
    switchScreen('setup');
  });

  dom.mTabP1.addEventListener('click', () => {
    state.mobileActiveBoard = 'p1';
    renderDraft();
  });
  dom.mTabP2.addEventListener('click', () => {
    state.mobileActiveBoard = 'p2';
    renderDraft();
  });

  dom.spotlightCard.addEventListener('dragstart', (e) => {
    e.dataTransfer.setData('text/plain', state.currentMember ? state.currentMember.id : '');
  });

  // Battle controls
  dom.contenderP1.addEventListener('click', () => castBattleVote('p1'));
  dom.contenderP2.addEventListener('click', () => castBattleVote('p2'));
  dom.battleTieBtn.addEventListener('click', () => castBattleVote('tie'));
  dom.battlePrevBtn.addEventListener('click', () => {
    if (state.battleIndex > 0) {
      state.battleIndex -= 1;
      renderBattle();
    }
  });
  dom.battleAutoBtn.addEventListener('click', () => {
    state.draftCategories.forEach((cat) => {
      if (!state.battleWinners[cat.id]) {
        state.battleWinners[cat.id] = Math.random() < 0.5 ? 'p1' : 'p2';
      }
    });
    showDuelResult();
  });

  // Result controls
  dom.downloadCardBtn.addEventListener('click', downloadShareCard);
  dom.playAgainBtn.addEventListener('click', () => startNewGame(state.swapFirstPlayer));
  dom.rematchSwapBtn.addEventListener('click', () => startNewGame(!state.swapFirstPlayer));
  dom.backHomeBtn.addEventListener('click', () => {
    renderSetup();
    switchScreen('setup');
  });

  // Keyboard shortcuts
  document.addEventListener('keydown', (e) => {
    const tag = (e.target && e.target.tagName) || '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (!dom.membersModal.hidden) {
      if (e.key === 'Escape') dom.membersModal.hidden = true;
      return;
    }

    if (state.activeScreen === 'draft' && e.code === 'Space') {
      e.preventDefault();
      if (!state.isSpinning && !state.currentMember && !(state.mode === 'cpu' && currentTurnPlayer() === 'p2')) {
        spinRoulette(false);
      }
    } else if (state.activeScreen === 'battle') {
      if (e.key === 'ArrowLeft') castBattleVote('p1');
      else if (e.key === 'ArrowRight') castBattleVote('p2');
    }
  });

  // Members modal controls
  dom.openMembersBtn.addEventListener('click', () => {
    renderMembersModal();
    dom.membersModal.hidden = false;
  });
  dom.closeMembersModal.addEventListener('click', () => {
    dom.membersModal.hidden = true;
  });
  dom.membersModal.addEventListener('click', (e) => {
    if (e.target === dom.membersModal) dom.membersModal.hidden = true;
  });

  dom.newMemPhoto.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      state.pendingNewPhoto = await resizeImageToDataUrl(file);
      dom.newMemPhotoLabel.textContent = 'Siap ✓';
    } catch (_) {
      showToast('Gagal membaca file gambar.');
    }
  });

  dom.addMemberForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const nick = dom.newMemNick.value.trim();
    if (!nick) return;
    const newMem = {
      id: `mem_${Date.now()}`,
      name: nick.slice(0, 16),
      fullName: dom.newMemFull.value.trim().slice(0, 36),
      team: dom.newMemTeam.value,
      role: '',
      photo: state.pendingNewPhoto || undefined,
    };
    state.members.unshift(newMem);
    saveMembers();
    state.pendingNewPhoto = null;
    dom.newMemNick.value = '';
    dom.newMemFull.value = '';
    dom.newMemPhoto.value = '';
    dom.newMemPhotoLabel.textContent = 'Foto';
    renderMembersModal();
    renderSetup();
    showToast(`${newMem.name} ditambahkan ke daftar member!`);
  });

  dom.memberSearchInput.addEventListener('input', renderMembersModal);
  dom.memberFilterTeam.addEventListener('change', renderMembersModal);

  dom.membersModalList.addEventListener('click', (e) => {
    const delBtn = e.target.closest('[data-del-mem]');
    if (delBtn) {
      const id = delBtn.dataset.delMem;
      state.members = state.members.filter((m) => m.id !== id);
      saveMembers();
      renderMembersModal();
      renderSetup();
      return;
    }

    const photoBtn = e.target.closest('[data-photo-mem]');
    if (photoBtn) {
      state.replacingMemberId = photoBtn.dataset.photoMem;
      dom.replacePhotoInput.value = '';
      dom.replacePhotoInput.click();
    }
  });

  dom.replacePhotoInput.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file || !state.replacingMemberId) return;
    try {
      const dataUrl = await resizeImageToDataUrl(file);
      const mem = state.members.find((m) => m.id === state.replacingMemberId);
      if (mem) {
        mem.photo = dataUrl;
        saveMembers();
        renderMembersModal();
        showToast(`Foto ${mem.name} diperbarui!`);
      }
    } catch (_) {
      showToast('Gagal memproses foto.');
    }
    state.replacingMemberId = null;
  });

  dom.resetMembersBtn.addEventListener('click', () => {
    state.members = DEFAULT_MEMBERS.map((m) => ({ ...m }));
    saveMembers();
    renderMembersModal();
    renderSetup();
    showToast('Daftar member dikembalikan ke default.');
  });

  // Init
  renderSetup();

  // [TITIK 3 — TEMPEL DI SINI]
  BGM.applyMute();
  BGM.play();

  const unlockBgm = () => {
    if (!BGM.unlocked && !Sound.muted) {
      BGM.play();
    }
    document.removeEventListener('pointerdown', unlockBgm);
    document.removeEventListener('keydown', unlockBgm);
  };
  document.addEventListener('pointerdown', unlockBgm, { once: true });
  document.addEventListener('keydown', unlockBgm, { once: true });
  // [AKHIR TITIK 3]
})();