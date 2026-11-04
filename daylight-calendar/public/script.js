/* Daylight Calendar - Main JavaScript */

console.log('[INFO] Initializing Daylight Calendar client...');

// Global variables
let inactivityTimer;
let weatherForecastData = [];
let weatherTemperatureUnit = '°';
let weatherPrecipitationUnit = '';
let activeWeatherPopover = null;
let calendar;
let calendarCurrentDay = null;
// Session-only snapshots: keep the last good result per range, including empty
// ranges. Never persist private household events to browser storage.
const calendarEventCache = new Map();
const calendarEventRequests = new Map();
let calendarFetchSequence = 0;
let calendarSyncState = { phase: 'loading', message: 'Loading events…' };
let clockTimer = null;
let calendarSizeObserver = null;
let calendarSizeAnimationFrame = null;
let calendarLastObservedSize = { width: 0, height: 0 };
let allCalendarUsers = [];
let settingsProfileCache = [];
let activeCalendarUsers = new Set();
let calendarUserFiltersReady = false;
const supportedThemes = ['light', 'dark', 'pastel', 'forest', 'ocean', 'sunset'];
let selectedTheme = 'light';
let automaticThemeTimer = null;
const initializedFrameContent = new WeakMap();
let displayedMealWeek = moment().startOf('week');
let persistedMealTypes = ['Breakfast', 'Lunch', 'Dinner'];
let recipeBookRecipes = [];
let selectedRecipeId = null;
let recipePickerActive = false;
let householdLists = [];
let selectedListId = null;
let listsPollTimer = null;
let listEditInProgress = false;
let listPeople = [];
let receiptRecords = [];
let receiptPollTimer = null;
let receiptVisibilityListenerAdded = false;
let activeReceiptReview = null;
let receiptCropBitmap = null;
let receiptCropBounds = { x: 0, y: 0, width: 1, height: 1 };
let receiptCropGesture = null;
let receiptCropResizeObserver = null;
let receiptUploadRequest = null;
const RECEIPT_CATEGORIES = ['produce', 'dairy', 'meat', 'bakery', 'pantry', 'frozen', 'snacks', 'drinks', 'household', 'other'];
let choreProfiles = [];
let choreRewards = [];
// Session-only filters: new profiles are visible by default.
const hiddenChoreProfileIds = new Set();
let choreBoardSnapshot = null;
let choreRefreshTimer = null;
let pendingStarAwards = [];
let pendingRewardRedemption = null;
let showCompletedChores = true;
let cleanupChoreManageMenu = null;
let screenTimeSnapshot = null;
let gameLibrary = [];
let selectedGameProfileId = null;
let pendingGameOverridePin = null;
let activeGameSession = null;
let activeGame = null;
let gameTimerInterval = null;
let gameHeartbeatInterval = null;
let gameServerRemainingSeconds = null;
let gameServerSyncTime = 0;
let shownGameWarnings = new Set();
let selectedGrantMinutes = 15;
let screenTimeSettingsSnapshot = null;
let faceProfilesSnapshot = null;
let faceDescriptorSnapshot = null;
let faceApiScriptPromise = null;
let faceModelsPromise = null;
let faceRecognitionStream = null;
let faceRecognitionTimer = null;
let faceRecognitionRunId = 0;
let faceRecognitionMatcher = null;
let faceRecognitionStreak = { profileId: null, count: 0 };
let faceEnrollmentStream = null;
let faceEnrollmentTimer = null;
let faceEnrollmentRunId = 0;
let faceEnrollmentState = null;
let pendingFaceSelection = null;
const suppressedFaceProfiles = new Map();
let appDialogResolver = null;
let addonLivenessTimer = null;
let loadedAddonVersion = null;
let addonLivenessFailures = 0;
let addonRestartDetected = false;
let addonReloadPendingReason = null;
let schoolMenuDate = moment().format('YYYY-MM-DD');
let schoolMenuSettingsSchools = [];
let schoolMenuSettingsSnapshot = null;
let schoolMenuSelectedSlug = '';
let schoolMenuScrollObserver = null;
let adminSession = null;
let adminSessionTimer = null;
let parentCheckFlow = null;
let parentCheckPin = '';
let parentCheckStream = null;
let parentCheckTimer = null;
let parentCheckRunId = 0;
let parentCheckStreak = { profileId: null, descriptors: [] };
let doorCheckSettingsSnapshot = null;
let doorCheckFlow = null;
let doorCheckStream = null;
let doorCheckTimer = null;
let doorCheckRunId = 0;
let activeDoorAudioCapture = null;
let doorVoiceTestRunId = 0;
let doorCheckLastFocus = null;

const ADDON_LIVENESS_POLL_MS = 60 * 1000;
const ADDON_LIVENESS_MAX_BACKOFF_MS = 5 * 60 * 1000;
const ADDON_LIVENESS_FAILURE_THRESHOLD = 2;
const ADDON_LIVENESS_RELOAD_DEFER_MS = 15 * 1000;

// Display settings (default values)
let displaySettings = {
  autoNightMode: true,
  nightModeStart: '20:00',
  nightModeEnd: '07:00',
  screenBurnProtection: true,
  dimAfterMinutes: 10,
  displayClock: false
};

// Initial setup
document.addEventListener('DOMContentLoaded', function () {
  console.log('[INFO] DOM Content Loaded');
  initializeAnnouncements();

  // Load configuration first
  fetch('api/config')
    .then(response => response.json())
    .then(config => {
      window.appConfig = config;
      console.log('[INFO] Loaded configuration:', config);

      // Setup sidebar and UI
      initializeSidebar();
      initializeGlobalUI();

      startAddonLivenessMonitor(config.addon_version);

      // Setup turbo frame event listeners
      setupTurboFrameListeners();

      if (config.development_mode) {
        document.getElementById('debug-tab').style.display = 'flex';
        console.log('[INFO] Debug mode enabled - showing debug tab');
      }
    })
    .catch(error => {
      console.error('[ERROR] Failed to load configuration:', error);
      // Continue with default config
      window.appConfig = {
        theme: 'light',
        show_weather: true,
        development_mode: false
      };
      initializeSidebar();
      initializeGlobalUI();
      startAddonLivenessMonitor(null);
      setupTurboFrameListeners();
    });
});

// Announcements (Home Assistant's `daylight_announce` event, or POST api/announcements) arrive over
// socket.io. One card shows the current announcement; later ones queue behind it. Speech prefers the
// server's Home Assistant voice clip and falls back to the browser's own voice.
const ANNOUNCEMENT_AUDIO_WAIT_MS = 8000;
const announcementQueue = [];
const announcementAudio = new Map(); // id -> { state: 'pending' | 'ready' | 'none', url }
let announcementSocket = null;
let announcementDismissTimer = null;
let announcementAudioWaitTimer = null;
let announcementSpokenId = null;
let announcementPlayer = null;
let announcementAudioContext = null;
let announcementChimeEndsAt = 0;

function initializeAnnouncements() {
  document.getElementById('announcement-dismiss')?.addEventListener('click', dismissAnnouncement);
  if (typeof window.io !== 'function') {
    console.warn('[WARN] socket.io client is missing; announcements are disabled');
    return;
  }
  // Relative to the page, so it works under Home Assistant ingress and on the kiosk's own origin.
  const basePath = window.location.pathname.replace(/[^/]*$/, '');
  announcementSocket = window.io({ path: `${basePath}socket.io` });
  window.DaylightVoice?.attachSocket(announcementSocket);
  announcementSocket.on('announcement', receiveAnnouncement);
  announcementSocket.on('announcement-audio', receiveAnnouncementAudio);
}

function receiveAnnouncement(announcement) {
  if (!announcement?.id || announcementQueue.some(item => item.id === announcement.id)) return;
  if (announcement.speak && !announcementAudio.has(announcement.id)) {
    announcementAudio.set(announcement.id, { state: 'pending', url: null });
  }
  announcementQueue.push(announcement);
  wakeScreen();
  if (announcementQueue.length === 1) showCurrentAnnouncement();
  else renderAnnouncementCount();
}

function receiveAnnouncementAudio({ id, audioUrl } = {}) {
  if (!id) return;
  announcementAudio.set(id, audioUrl ? { state: 'ready', url: audioUrl } : { state: 'none', url: null });
  if (announcementQueue[0]?.id === id) speakCurrentAnnouncement();
}

function renderAnnouncementCount() {
  const count = document.getElementById('announcement-count');
  if (count) count.textContent = announcementQueue.length > 1 ? `1 of ${announcementQueue.length}` : '';
}

function showCurrentAnnouncement() {
  const card = document.getElementById('announcement-card');
  const current = announcementQueue[0];
  clearTimeout(announcementDismissTimer);
  clearTimeout(announcementAudioWaitTimer);
  if (!card) return;
  if (!current) {
    card.hidden = true;
    return;
  }
  document.getElementById('announcement-icon').textContent = current.icon || 'campaign';
  document.getElementById('announcement-title').textContent = current.title || '';
  document.getElementById('announcement-message').textContent = current.message;
  card.classList.toggle('is-urgent', current.priority === 'urgent');
  card.hidden = false;
  renderAnnouncementCount();
  if (current.priority !== 'urgent') {
    announcementDismissTimer = setTimeout(dismissAnnouncement, (current.durationSeconds || 45) * 1000);
  }
  playAnnouncementChime();
  if (!current.speak) return;
  speakCurrentAnnouncement();
  announcementAudioWaitTimer = setTimeout(() => {
    if (announcementAudio.get(current.id)?.state !== 'pending') return;
    announcementAudio.set(current.id, { state: 'none', url: null });
    speakCurrentAnnouncement();
  }, ANNOUNCEMENT_AUDIO_WAIT_MS);
}

function speakCurrentAnnouncement() {
  const current = announcementQueue[0];
  if (!current?.speak || announcementSpokenId === current.id) return;
  const chimeRemaining = announcementChimeEndsAt - Date.now();
  if (chimeRemaining > 0) {
    setTimeout(speakCurrentAnnouncement, chimeRemaining);
    return;
  }
  const audio = announcementAudio.get(current.id);
  if (!audio || audio.state === 'pending') return;
  announcementSpokenId = current.id;
  clearTimeout(announcementAudioWaitTimer);
  if (audio.state !== 'ready') {
    speakWithBrowserVoice(current);
    return;
  }
  announcementPlayer = announcementPlayer || new Audio();
  announcementPlayer.src = audio.url;
  announcementPlayer.play().catch(error => {
    console.warn('[WARN] Announcement audio was blocked; using the browser voice:', error.message);
    speakWithBrowserVoice(current);
  });
}

function speakWithBrowserVoice(announcement) {
  try {
    if (!('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(new SpeechSynthesisUtterance(
      announcement.title ? `${announcement.title}. ${announcement.message}` : announcement.message
    ));
  } catch (error) {
    console.warn('[WARN] Browser voice is unavailable:', error.message);
  }
}

// A short two-note chime generated in Web Audio, so no sound file ships with the add-on.
function playAnnouncementChime() {
  try {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return;
    announcementAudioContext = announcementAudioContext || new AudioContextClass();
    const context = announcementAudioContext;
    if (context.state === 'suspended') context.resume().catch(() => {});
    const start = context.currentTime + 0.02;
    [[880, 0], [1320, 0.18]].forEach(([frequency, offset]) => {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.type = 'sine';
      oscillator.frequency.value = frequency;
      gain.gain.setValueAtTime(0.0001, start + offset);
      gain.gain.exponentialRampToValueAtTime(0.25, start + offset + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + offset + 0.35);
      oscillator.connect(gain).connect(context.destination);
      oscillator.start(start + offset);
      oscillator.stop(start + offset + 0.4);
    });
    announcementChimeEndsAt = Date.now() + 650;
  } catch (error) {
    console.warn('[WARN] Announcement chime is unavailable:', error.message);
  }
}

function dismissAnnouncement() {
  const dismissed = announcementQueue.shift();
  if (dismissed) announcementAudio.delete(dismissed.id);
  if (announcementPlayer && !announcementPlayer.paused) announcementPlayer.pause();
  if ('speechSynthesis' in window) window.speechSynthesis.cancel();
  showCurrentAnnouncement();
}

async function initializeAnnouncementSettings() {
  const form = document.getElementById('announcement-settings-form');
  if (!form || form.dataset.initialized === 'true') return;
  form.dataset.initialized = 'true';
  const status = document.getElementById('announcement-settings-status');
  const select = document.getElementById('announcement-tts-engine');
  try {
    const [settings, engines] = await Promise.all([
      fetch('api/announcements/settings').then(response => response.json()),
      fetch('api/announcements/tts-engines').then(response => (response.ok ? response.json() : [])).catch(() => [])
    ]);
    engines.forEach(engine => {
      const option = document.createElement('option');
      option.value = engine.entityId;
      option.textContent = engine.name;
      select.append(option);
    });
    if (settings.ttsEngine && ![...select.options].some(option => option.value === settings.ttsEngine)) {
      const option = document.createElement('option');
      option.value = settings.ttsEngine;
      option.textContent = `${settings.ttsEngine} (not found)`;
      select.append(option);
    }
    select.value = settings.ttsEngine || '';
    document.getElementById('announcement-speak').checked = settings.speak;
    document.getElementById('announcement-quiet-start').value = settings.quietStart;
    document.getElementById('announcement-quiet-end').value = settings.quietEnd;
    if (!engines.length) status.textContent = 'No Home Assistant voice found — the panel will use its built-in voice.';
  } catch (error) {
    status.textContent = 'Announcement settings could not be loaded.';
  }
  form.addEventListener('submit', event => {
    event.preventDefault();
    void requestAdminAuthorization({
      title: 'Save announcements',
      prompt: 'Verify parent access to continue.',
      onAuthorized: saveAnnouncementSettings
    });
  });
  document.getElementById('announcement-test')?.addEventListener('click', sendTestAnnouncement);
}

async function saveAnnouncementSettings() {
  const status = document.getElementById('announcement-settings-status');
  try {
    await screenTimeRequest('api/announcements/settings', {
      method: 'PUT',
      body: JSON.stringify({
        speak: document.getElementById('announcement-speak').checked,
        ttsEngine: document.getElementById('announcement-tts-engine').value || null,
        quietStart: document.getElementById('announcement-quiet-start').value,
        quietEnd: document.getElementById('announcement-quiet-end').value
      })
    });
    touchAdminSession();
    status.textContent = 'Announcement settings saved.';
  } catch (error) {
    status.textContent = error.status === 403 && error.message === 'Parent session is not valid'
      ? 'Parent check expired — tap Save again.' : error.message;
  }
}

async function sendTestAnnouncement() {
  const status = document.getElementById('announcement-settings-status');
  try {
    const response = await fetch('api/announcements', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Test', message: 'This is how announcements look and sound on the panel.', icon: 'campaign' })
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'The test announcement could not be sent.');
    status.textContent = data.speak ? 'Sent — you should see and hear it now.'
      : 'Sent — shown without sound (quiet hours, or speech is off).';
  } catch (error) {
    status.textContent = error.message;
  }
}

async function initializeAssistantMemorySettings() {
  const list = document.getElementById('assistant-memory-list');
  if (!list || list.dataset.bound === 'true') return;
  list.dataset.bound = 'true';
  list.addEventListener('click', event => {
    const button = event.target.closest('[data-delete-assistant-memory]');
    if (!button) return;
    void deleteAssistantMemory(button.dataset.deleteAssistantMemory, button.dataset.memoryPreview || 'this memory');
  });
  document.getElementById('delete-all-assistant-memory')?.addEventListener('click', () => {
    void deleteAllAssistantMemory();
  });
  await loadAssistantMemories();
}

async function loadAssistantMemories() {
  const list = document.getElementById('assistant-memory-list');
  const count = document.getElementById('assistant-memory-count');
  const deleteAll = document.getElementById('delete-all-assistant-memory');
  const status = document.getElementById('assistant-memory-status');
  if (!list || !count || !deleteAll || !status) return;
  try {
    const response = await fetch('api/assistant-memory', { cache: 'no-store' });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'Assistant memory could not be loaded.');
    count.textContent = `${data.count} of ${data.limit}`;
    deleteAll.disabled = data.count === 0;
    list.innerHTML = data.memories.length ? data.memories.map(memory => {
      const people = (memory.people || []).map(person =>
        `<span class="assistant-memory-person">${escapeHtml(person.name || 'Unnamed')}</span>`).join('');
      const preview = memory.text.length > 60 ? `${memory.text.slice(0, 57)}…` : memory.text;
      return `<article class="assistant-memory-item">
        <div class="assistant-memory-copy">
          <p>${escapeHtml(memory.text)}</p>
          <div class="assistant-memory-meta">
            <time datetime="${escapeHtml(memory.createdAt)}">${escapeHtml(String(memory.createdAt || '').slice(0, 10))}</time>
            ${people ? `<span class="assistant-memory-people">${people}</span>` : ''}
          </div>
        </div>
        <button type="button" class="btn btn-danger assistant-memory-delete" data-delete-assistant-memory="${escapeHtml(memory.id)}" data-memory-preview="${escapeHtml(preview)}" aria-label="Delete memory: ${escapeHtml(preview)}">
          <i class="material-icons" aria-hidden="true">delete</i><span>Delete</span>
        </button>
      </article>`;
    }).join('') : '<p class="assistant-memory-empty">Nothing has been remembered yet.</p>';
    status.textContent = '';
  } catch (error) {
    list.innerHTML = '<p class="assistant-memory-empty">Memories are unavailable.</p>';
    count.textContent = 'Unavailable';
    deleteAll.disabled = true;
    status.textContent = error.message;
  }
}

async function deleteAssistantMemory(memoryId, preview) {
  const confirmed = await requestAppConfirmation('Delete memory?', `Forget “${preview}”?`, 'Delete');
  if (!confirmed) return;
  await requestAdminAuthorization({
    title: 'Delete assistant memory',
    prompt: 'Verify parent access to forget this household fact.',
    onAuthorized: async () => {
      await screenTimeRequest(`api/assistant-memory/${encodeURIComponent(memoryId)}`, { method: 'DELETE', body: '{}' });
      touchAdminSession();
      await loadAssistantMemories();
      document.getElementById('assistant-memory-status').textContent = 'Memory deleted.';
    }
  });
}

async function deleteAllAssistantMemory() {
  const confirmed = await requestAppConfirmation('Delete all memories?', 'This removes every fact saved by the assistant and cannot be undone.', 'Delete all');
  if (!confirmed) return;
  await requestAdminAuthorization({
    title: 'Delete all assistant memory',
    prompt: 'Verify parent access to delete every saved household fact.',
    onAuthorized: async () => {
      const result = await screenTimeRequest('api/assistant-memory', { method: 'DELETE', body: '{}' });
      touchAdminSession();
      await loadAssistantMemories();
      document.getElementById('assistant-memory-status').textContent = `${result.deleted} memories deleted.`;
    }
  });
}

function startAddonLivenessMonitor(addonVersion) {
  loadedAddonVersion = addonVersion || null;
  scheduleAddonLivenessCheck(ADDON_LIVENESS_POLL_MS);
}

function scheduleAddonLivenessCheck(delay) {
  if (addonLivenessTimer) clearTimeout(addonLivenessTimer);
  addonLivenessTimer = window.setTimeout(checkAddonLiveness, delay);
}

function canReloadForAddonUpdate() {
  if (document.querySelector('.modal.show') || listEditInProgress) return false;

  const activeElement = document.activeElement;
  return !activeElement?.matches('input, textarea, select, [contenteditable="true"]');
}

function reloadForAddonUpdate(reason) {
  addonReloadPendingReason ||= reason;

  if (!canReloadForAddonUpdate()) {
    console.info(`[INFO] Delaying add-on reload while the panel is in use: ${addonReloadPendingReason}`);
    scheduleAddonLivenessCheck(ADDON_LIVENESS_RELOAD_DEFER_MS);
    return;
  }

  console.info(`[INFO] Reloading Daylight after ${addonReloadPendingReason}`);
  window.location.reload();
}

async function checkAddonLiveness() {
  try {
    const response = await fetch('api/config', { cache: 'no-store' });
    if (!response.ok) throw new Error(`Config check failed: ${response.status}`);

    const config = await response.json();
    const reportedVersion = config.addon_version || null;
    const restarted = addonRestartDetected;
    addonLivenessFailures = 0;
    addonRestartDetected = false;

    if (loadedAddonVersion && reportedVersion && reportedVersion !== loadedAddonVersion) {
      reloadForAddonUpdate(`add-on version changed from ${loadedAddonVersion} to ${reportedVersion}`);
      return;
    }

    if (restarted) {
      reloadForAddonUpdate('the add-on became available again after restarting');
      return;
    }

    if (addonReloadPendingReason) {
      reloadForAddonUpdate(addonReloadPendingReason);
      return;
    }

    scheduleAddonLivenessCheck(ADDON_LIVENESS_POLL_MS);
  } catch (error) {
    addonLivenessFailures += 1;
    if (addonLivenessFailures >= ADDON_LIVENESS_FAILURE_THRESHOLD) {
      addonRestartDetected = true;
    }

    const backoff = Math.min(
      ADDON_LIVENESS_POLL_MS * (2 ** Math.min(addonLivenessFailures, 3)),
      ADDON_LIVENESS_MAX_BACKOFF_MS
    );
    console.warn(`[WARN] Add-on liveness check failed (${addonLivenessFailures}); retrying in ${Math.round(backoff / 1000)} seconds`, error);
    scheduleAddonLivenessCheck(backoff);
  }
}

// Setup Turbo frame event listeners
function setupTurboFrameListeners() {
  console.log('[DEBUG] Setting up Turbo frame event listeners...');
  document.removeEventListener('turbo:frame-load', handleTurboFrameLoad);
  document.addEventListener('turbo:frame-load', handleTurboFrameLoad);

  // Config is fetched after DOMContentLoaded, so some eager Turbo frames may
  // already have completed before this listener exists. Initialize them now.
  document.querySelectorAll('turbo-frame[complete]').forEach(initializeLoadedFrame);
}

function handleTurboFrameLoad(event) {
  initializeLoadedFrame(event.target);
}

function initializeLoadedFrame(frame) {
  if (!frame?.id) return;
  const contentMarker = frame.firstElementChild;
  if (contentMarker && initializedFrameContent.get(frame) === contentMarker) return;
  if (contentMarker) initializedFrameContent.set(frame, contentMarker);
  console.log('[DEBUG] Initializing loaded frame:', frame.id);
  setupModals();

  switch (frame.id) {
    case 'calendar-content':
      initializeCalendarPage();
      break;
    case 'chores-content':
      initializeChoresPage();
      break;
    case 'meals-content':
      initializeMealsPage();
      break;
    case 'lists-content':
      initializeListsPage();
      break;
    case 'pantry-content':
      initializePantryPage();
      break;
    case 'games-content':
      initializeGamesPage();
      break;
    case 'settings-content':
      initializeSettingsPage();
      break;
    case 'api-test-content':
      initializeDebugPage();
      break;
    default:
      console.log('[DEBUG] Unknown frame loaded:', frame.id);
  }
}

// Initialize calendar page
function initializeCalendarPage() {
  console.log('[INFO] Initializing calendar page...');

  // Wait for elements to be available in the DOM
  setTimeout(async () => {
    // Update time and weather first
    updateClock();
    fetchWeather();

    // People load independently; events remain visible until their filters are ready.
    loadUserToggles().then(() => {
      if (calendar) calendar.refetchEvents();
    });
    initializeCalendarRefresh();
    await refreshCalendarNow();
    await initializeSchoolMenuCalendar();
    await initializeDoorCheckCalendar();
    console.log('[INFO] Calendar page initialized');
  }, 100);
}

// Initialize chores page
function initializeChoresPage() {
  console.log('[INFO] Initializing chores page...');

  // Wait for elements to be available
  setTimeout(async () => {
    console.log('[DEBUG] Looking for chores page elements...');
    const choresContent = document.getElementById('chores-content');
    if (!choresContent || choresContent.dataset.choresInitialized === 'true') return;
    choresContent.dataset.choresInitialized = 'true';
    cleanupChoreManageMenu?.();

    // Setup chore page buttons
    const toggleCompletedBtn = document.getElementById('toggle-completed');
    const manageButton = document.getElementById('chore-manage-button');
    const manageMenu = document.getElementById('chore-manage-menu');
    const addChoreBtn = document.getElementById('add-chore-button');
    const addChoreModal = document.getElementById('add-chore-modal');
    const addChoreForm = document.getElementById('add-chore-form');

    console.log('[DEBUG] Chores elements found:', {
      toggleCompletedBtn: !!toggleCompletedBtn,
      manageButton: !!manageButton,
      addChoreBtn: !!addChoreBtn,
      addChoreModal: !!addChoreModal,
      addChoreForm: !!addChoreForm
    });

    if (manageButton && manageMenu) {
      const closeManageMenu = (restoreFocus = false) => {
        if (manageMenu.hidden) return;
        manageMenu.hidden = true;
        manageButton.setAttribute('aria-expanded', 'false');
        if (restoreFocus) manageButton.focus();
      };
      const openManageMenu = () => {
        manageMenu.hidden = false;
        manageButton.setAttribute('aria-expanded', 'true');
        manageMenu.querySelector('button')?.focus();
      };

      manageButton.addEventListener('click', () => {
        if (manageMenu.hidden) openManageMenu();
        else closeManageMenu();
      });
      manageButton.addEventListener('keydown', event => {
        if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return;
        event.preventDefault();
        openManageMenu();
      });
      manageMenu.addEventListener('click', event => {
        if (event.target.closest('button')) closeManageMenu();
      });
      const closeOnOutsideTap = event => {
        if (!manageMenu.hidden && !event.target.closest('.chore-manage')) closeManageMenu();
      };
      const closeOnEscape = event => {
        if (event.key === 'Escape' && !manageMenu.hidden) {
          event.preventDefault();
          closeManageMenu(true);
        }
      };
      document.addEventListener('pointerdown', closeOnOutsideTap);
      document.addEventListener('keydown', closeOnEscape);
      cleanupChoreManageMenu = () => {
        document.removeEventListener('pointerdown', closeOnOutsideTap);
        document.removeEventListener('keydown', closeOnEscape);
        cleanupChoreManageMenu = null;
      };
    }

    if (toggleCompletedBtn) {
      toggleCompletedBtn.addEventListener('click', () => {
        showCompletedChores = !showCompletedChores;
        toggleCompletedBtn.innerHTML = showCompletedChores
          ? '<i class="material-icons">visibility_off</i> Hide Completed'
          : '<i class="material-icons">visibility</i> Show Completed';
        fetchAndDisplayChores();
      });
      console.log('[DEBUG] Toggle completed button listener added');
    }

    if (addChoreBtn && addChoreModal) {
      addChoreBtn.addEventListener('click', () => openChoreForm());
      console.log('[DEBUG] Add chore button listener added');
    }

    if (addChoreForm) {
      setupChoreScheduleFields(addChoreForm, 'dueDate', 'repeat');
      addChoreForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const editUid = addChoreForm.dataset.editUid;
        const formData = new FormData(addChoreForm);
        const choreData = Object.fromEntries(formData);
        const assignedProfileIds = [...document.querySelectorAll('#chore-assignee-options input:checked')].map(input => input.value);
        const errorElement = document.getElementById('add-chore-error');
        const submitButton = addChoreForm.querySelector('[type="submit"]');
        if (submitButton.disabled) return;
        submitButton.disabled = true;
        errorElement.textContent = '';

        try {
          const response = await fetch(editUid ? `api/chores/${encodeURIComponent(editUid)}` : 'api/chores', {
            method: editUid ? 'PUT' : 'POST',
            headers: {
              'Content-Type': 'application/json'
            },
            body: JSON.stringify({
              item: choreData.choreName.trim(),
              assignedProfileIds,
              dueDate: choreData.dueDate || null,
              recurrence: choreData.repeat === 'none' ? null : { frequency: choreData.repeat },
              starValue: Number(choreData.starValue),
              upForGrabs: assignedProfileIds.length === 0
            })
          });

          if (response.ok) {
            addChoreModal.classList.remove('show');
            addChoreForm.reset();
            setupChoreScheduleFields(addChoreForm, 'dueDate', 'repeat');
            if (editUid) {
              choreBoardFocusUid = editUid;
              choreMobileLane = getChoreLane((await response.json()).chore);
            }
            await fetchAndDisplayChores();
            if (editUid) {
              document.querySelector(`#chore-board [data-chore-id="${CSS.escape(editUid)}"]`)?.focus();
              showChoreBoardMessage('Chore updated.');
            } else addChoreBtn?.focus();
          } else {
            const data = await response.json().catch(() => ({}));
            throw new Error(data.error || (editUid ? 'Unable to save this chore' : 'Unable to add this chore'));
          }
        } catch (error) {
          console.error('[ERROR] Error saving chore:', error);
          if (errorElement) errorElement.textContent = error.message;
        } finally {
          submitButton.disabled = false;
        }
      });
      console.log('[DEBUG] Add chore form listener added');
    }

    setupStarsAndRewardsHandlers();
    setupRoutineHandlers();
    await populateChoreAssignees();
    loadChoreSettingsDefault();
    fetchAndDisplayChores();
    clearInterval(choreRefreshTimer);
    choreRefreshTimer = setInterval(() => {
      if (!document.getElementById('chore-board')) return clearInterval(choreRefreshTimer);
      if (!document.hidden) fetchAndDisplayChores();
    }, 60 * 1000);
  }, 100);
}

async function populateChoreAssignees() {
  const options = document.getElementById('chore-assignee-options');
  if (!options) return;
  options.innerHTML = '<span class="chore-profile-loading">Loading profiles…</span>';

  try {
    const response = await fetch('api/users');
    if (!response.ok) throw new Error('Failed to load users');
    choreProfiles = await response.json();
    renderChoreAssigneeOptions();
  } catch (error) {
    console.error('[ERROR] Failed to populate chore assignees:', error);
    options.innerHTML = '<span class="chore-profile-loading">Profiles unavailable</span>';
  }
}

function openChoreForm(chore = null) {
  const modal = document.getElementById('add-chore-modal');
  const form = document.getElementById('add-chore-form');
  if (!modal || !form) return;
  form.reset();
  form.dataset.editUid = chore?.uid || '';
  form.elements.choreName.value = chore?.summary || '';
  form.elements.dueDate.value = chore?.dueDate || (chore?.due || '').slice(0, 10);
  form.elements.starValue.value = chore?.starValue || form.elements.starValue.defaultValue;
  form.elements.repeat.value = chore?.recurrence?.frequency || 'none';
  renderChoreAssigneeOptions(chore?.assignedProfileIds || []);
  setupChoreScheduleFields(form, 'dueDate', 'repeat');
  document.getElementById('chore-form-title').textContent = chore ? 'Edit Chore' : 'Add New Chore';
  modal.querySelector('.chore-assignment-help').textContent = chore?.status === 'completed'
    ? 'Leave everyone unchecked to remove the assignment. This chore will stay Done.'
    : 'Leave everyone unchecked to put this chore in Up for Grabs.';
  document.getElementById('add-chore-error').textContent = '';
  form.querySelector('[type="submit"]').innerHTML = chore
    ? '<i class="material-icons" aria-hidden="true">save</i> Save Changes'
    : '<i class="material-icons" aria-hidden="true">add_circle</i> Add Chore';
  document.getElementById('chore-detail-modal')?.classList.remove('show');
  modal.classList.add('show');
  form.elements.choreName.focus();
}

function renderChoreAssigneeOptions(selectedProfileIds) {
  const options = document.getElementById('chore-assignee-options');
  if (!options) return;
  // Background star/profile refreshes must preserve an in-progress assignment.
  selectedProfileIds ??= [...options.querySelectorAll('input:checked')].map(input => input.value);
  options.innerHTML = choreProfiles.length ? choreProfiles.map(profile => `
    <label class="chore-profile-option" style="--profile-color:${escapeHtml(getValidCalendarColor(profile.color))}">
      <input type="checkbox" value="${escapeHtml(profile.id)}" ${selectedProfileIds.includes(profile.id) ? 'checked' : ''}>
      <span class="calendar-profile-initials">${escapeHtml(getProfileInitials(profile.name))}</span>
      <span>${escapeHtml(profile.name || 'Unnamed')}</span>
    </label>`).join('') : '<span class="chore-profile-loading">No profiles yet</span>';
}

function initializeMealsPage() {
  console.log('[INFO] Initializing meals page...');

  setTimeout(() => {
    const mealsContent = document.getElementById('meals-content');
    if (!mealsContent || mealsContent.dataset.mealsInitialized === 'true') return;
    mealsContent.dataset.mealsInitialized = 'true';

    // Setup meal page buttons
    const prevWeekBtn = document.getElementById('prev-week');
    const nextWeekBtn = document.getElementById('next-week');
    const recipeBookBtn = document.getElementById('recipe-book-button');
    const groceryListBtn = document.getElementById('grocery-list-button');
    const addMealBtn = document.getElementById('add-meal-button');
    const mealCategoriesBtn = document.getElementById('meal-categories-button');

    // Modals
    const recipeBookModal = document.getElementById('recipe-book-modal');
    const groceryListModal = document.getElementById('grocery-list-modal');
    const addMealModal = document.getElementById('add-meal-modal');
    const mealCategoriesModal = document.getElementById('meal-categories-modal');

    if (prevWeekBtn) {
      prevWeekBtn.onclick = () => {
        displayedMealWeek = displayedMealWeek.clone().subtract(1, 'week');
        fetchAndDisplayMeals();
      };
    }

    if (nextWeekBtn) {
      nextWeekBtn.onclick = () => {
        displayedMealWeek = displayedMealWeek.clone().add(1, 'week');
        fetchAndDisplayMeals();
      };
    }

    if (recipeBookBtn && recipeBookModal) {
      recipeBookBtn.onclick = openRecipeBook;
    }

    if (groceryListBtn && groceryListModal) {
      groceryListBtn.onclick = () => {
        console.log('[INFO] Grocery list button clicked');
        groceryListModal.classList.add('show');
        loadGroceryList();
      };
    }

    if (addMealBtn && addMealModal) {
      addMealBtn.onclick = () => {
        openMealForm();
      };
    }

    if (mealCategoriesBtn && mealCategoriesModal) {
      mealCategoriesBtn.onclick = () => {
        console.log('[INFO] Meal categories button clicked');
        mealCategoriesModal.classList.add('show');
      };
    }

    // Setup form submissions
    const addMealForm = document.getElementById('add-meal-form');
    const addGroceryForm = document.getElementById('add-grocery-item-form');

    if (addMealForm) {
      addMealForm.onsubmit = async (e) => {
        e.preventDefault();
        const formData = new FormData(addMealForm);
        const mealId = formData.get('mealId');
        const payload = {
          date: formData.get('mealDate'),
          mealType: formData.get('mealType'),
          description: formData.get('mealDescription'),
          cook: formData.get('mealCook'),
          recipeId: formData.get('recipeId') || null
        };
        const submitButton = addMealForm.querySelector('[type="submit"]');
        if (submitButton) submitButton.disabled = true;
        try {
          const response = await fetch(mealId ? `api/meals/${encodeURIComponent(mealId)}` : 'api/meals', {
            method: mealId ? 'PUT' : 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
          });
          if (!response.ok) {
            const data = await response.json().catch(() => ({}));
            throw new Error(data.error || 'Unable to save this meal');
          }
          addMealModal.classList.remove('show');
          addMealForm.reset();
          await fetchAndDisplayMeals();
        } catch (error) {
          const formError = document.getElementById('meal-form-error');
          if (formError) formError.textContent = error.message;
        } finally {
          if (submitButton) submitButton.disabled = false;
        }
      };
    }

    const selectRecipeBtn = document.getElementById('select-recipe-btn');
    if (selectRecipeBtn) {
      selectRecipeBtn.onclick = () => {
        recipePickerActive = true;
        if (recipeBookModal) recipeBookModal.classList.add('show');
        loadRecipes();
      };
    }

    const addRecipeButton = document.getElementById('add-recipe-button');
    if (addRecipeButton) addRecipeButton.onclick = () => openRecipeForm();

    const recipeForm = document.getElementById('recipe-form');
    if (recipeForm) recipeForm.onsubmit = submitRecipeForm;

    const addToMealPlanButton = document.getElementById('add-to-meal-plan');
    if (addToMealPlanButton) addToMealPlanButton.onclick = () => {
      const recipe = recipeBookRecipes.find(item => item.id === selectedRecipeId);
      if (recipe) {
        recipeBookModal?.classList.remove('show');
        openMealForm({ recipe });
      }
    };

    recipeBookModal?.querySelector('.modal-close')?.addEventListener('click', () => {
      recipePickerActive = false;
    });

    if (addGroceryForm) {
      addGroceryForm.onsubmit = async (e) => {
        e.preventDefault();
        const formData = new FormData(addGroceryForm);
        const input = document.getElementById('groceryItemName');
        try {
          const grocery = await getDefaultGroceryList();
          await listRequest(`api/lists/${encodeURIComponent(grocery.id)}/items`, {
            method: 'POST',
            body: JSON.stringify({ text: formData.get('groceryItemName'), quantity: formData.get('groceryItemQuantity') })
          });
          addGroceryForm.reset();
          await loadGroceryList();
          input?.focus();
        } catch (error) {
          showGroceryListError(error.message);
        }
      };
    }

    initializeSchoolMenuMeals();
    fetchAndDisplayMeals();
  }, 100);
}

function initializeGamesPage() {
  console.log('[INFO] Initializing games page...');
  const frame = document.getElementById('games-content');
  if (!frame || frame.dataset.gamesInitialized === 'true') return;
  frame.dataset.gamesInitialized = 'true';

  document.getElementById('profile-list')?.addEventListener('click', event => {
    const profile = event.target.closest('[data-game-profile]');
    if (profile) selectGameProfile(profile.dataset.gameProfile, 'manual');
  });
  document.getElementById('games-grid')?.addEventListener('click', event => {
    const remove = event.target.closest('[data-remove-game]');
    if (remove) return openGamePinModal('remove', { gameId: remove.dataset.removeGame });
    const launch = event.target.closest('[data-launch-game]');
    if (launch && !launch.disabled) startGameSession(launch.dataset.launchGame);
  });
  document.getElementById('add-game-button')?.addEventListener('click', () => {
    document.getElementById('add-game-error').textContent = '';
    document.getElementById('add-game-modal')?.classList.add('show');
    stopFaceRecognitionCamera({ clearBanner: true });
  });
  document.getElementById('add-game-form')?.addEventListener('submit', handleAddGame);
  document.getElementById('open-chores-from-games')?.addEventListener('click', () => {
    document.querySelector('.tab-item[data-tab-target="chores-content"]')?.click();
  });
  document.getElementById('parent-game-override')?.addEventListener('click', () => openGamePinModal('override'));
  document.getElementById('add-game-time')?.addEventListener('click', () => openGamePinModal('grant'));
  document.getElementById('game-blocking-list')?.addEventListener('click', completeBlockingChoreFromGames);
  document.getElementById('face-match-reject')?.addEventListener('click', rejectPendingFaceSelection);
  loadGamesPageData().then(loadFaceRecognitionForGames);
}

function listRequest(url, options = {}) {
  return fetch(url, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) }
  }).then(async response => {
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'Unable to sync lists');
    return data;
  });
}

function setListsSyncStatus(message, isError = false) {
  const status = document.getElementById('lists-sync-status');
  if (!status) return;
  status.textContent = message;
  status.classList.toggle('is-error', isError);
}

function formatListTime(value) {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

function isListsPageVisible() {
  return document.getElementById('lists-content')?.classList.contains('active-content');
}

async function loadHouseholdLists({ preserveEdit = false } = {}) {
  if (preserveEdit && listEditInProgress) return;
  try {
    householdLists = await listRequest('api/lists');
    if (!Array.isArray(householdLists)) householdLists = [];
    if (!selectedListId || !householdLists.some(list => list.id === selectedListId)) selectedListId = householdLists[0]?.id || null;
    renderListsPage();
    setListsSyncStatus(`Synced ${formatListTime(new Date().toISOString())}`);
  } catch (error) {
    setListsSyncStatus(`Sync failed: ${error.message}`, true);
    const workspace = document.getElementById('list-workspace-content');
    if (workspace && !householdLists.length) workspace.innerHTML = `<div class="lists-error">${escapeHtml(error.message)}. Your changes have not been discarded.</div>`;
  }
}

async function loadListPeople() {
  try {
    const users = await listRequest('api/users');
    listPeople = Array.isArray(users) ? users.filter(user => user?.name).map(user => user.name) : [];
  } catch (error) {
    listPeople = [];
  }
}

function renderListsPage() {
  const nav = document.getElementById('lists-nav');
  const workspace = document.getElementById('list-workspace-content');
  if (!nav || !workspace) return;
  if (!householdLists.length) {
    nav.innerHTML = '<div class="lists-empty">No lists yet.</div>';
    workspace.innerHTML = '<div class="lists-empty">Create a list to begin.</div>';
    return;
  }
  nav.innerHTML = householdLists.map(list => `
    <button type="button" class="list-nav-item${list.id === selectedListId ? ' is-selected' : ''}" data-list-id="${escapeHtml(list.id)}">
      <i class="material-icons" aria-hidden="true">${escapeHtml(list.icon || 'checklist')}</i>
      <span>${escapeHtml(list.name)}</span><small>${(list.items || []).filter(item => !item.checked).length}</small>
    </button>`).join('');
  const list = householdLists.find(candidate => candidate.id === selectedListId);
  if (!list) return;
  const items = [...(list.items || [])].sort((a, b) => a.position - b.position);
  const checkerOptions = [`<option value="Household">Household</option>`, ...listPeople.map(name => `<option value="${escapeHtml(name)}">${escapeHtml(name)}</option>`)].join('');
  workspace.innerHTML = `
    <div class="list-workspace-header">
      <form id="edit-list-form" class="edit-list-form">
        <input id="edit-list-name" maxlength="80" value="${escapeHtml(list.name)}" aria-label="List name">
        <input id="edit-list-icon" maxlength="40" value="${escapeHtml(list.icon || 'checklist')}" aria-label="Material icon name">
        <button type="submit" class="btn btn-secondary"><i class="material-icons" aria-hidden="true">save</i> Save List</button>
      </form>
      <button type="button" id="delete-list-button" class="btn btn-danger"><i class="material-icons" aria-hidden="true">delete</i> Delete List</button>
    </div>
    <form id="add-list-item-form" class="list-quick-add">
      <input id="list-item-text" name="text" type="text" maxlength="200" placeholder="Add an item…" autocomplete="off" required>
      <input id="list-item-quantity" name="quantity" type="text" maxlength="80" placeholder="Quantity" autocomplete="off">
      <button type="submit" class="btn btn-primary"><i class="material-icons" aria-hidden="true">add</i> Add Item</button>
    </form>
    <div class="list-controls">
      <label>Checking as <select id="list-checker">${checkerOptions}</select></label>
      <button type="button" id="clear-checked-button" class="btn btn-secondary"${items.some(item => item.checked) ? '' : ' disabled'}><i class="material-icons" aria-hidden="true">delete_sweep</i> Clear Checked</button>
    </div>
    <ul id="list-items" class="list-items">
      ${items.length ? items.map((item, index) => `
        <li class="list-item${item.checked ? ' is-checked' : ''}" data-item-id="${escapeHtml(item.id)}">
          <button type="button" class="list-item-check" data-action="toggle" aria-label="${item.checked ? 'Mark incomplete' : 'Mark complete'}"><i class="material-icons" aria-hidden="true">${item.checked ? 'check_circle' : 'radio_button_unchecked'}</i></button>
          <div class="list-item-fields">
            <input class="list-item-text-edit" value="${escapeHtml(item.text)}" aria-label="Item text">
            <input class="list-item-quantity-edit" value="${escapeHtml(item.quantity || '')}" aria-label="Item quantity">
            ${item.checked ? `<span class="list-item-meta">Checked by ${escapeHtml(item.checkedBy || 'Household')} · ${escapeHtml(formatListTime(item.checkedAt))}</span>` : ''}
          </div>
          <div class="list-item-actions" aria-label="Item actions">
            <button type="button" class="btn-icon" data-action="save" aria-label="Save item"><i class="material-icons" aria-hidden="true">save</i></button>
            <button type="button" class="btn-icon" data-action="up" aria-label="Move item up"${index === 0 ? ' disabled' : ''}><i class="material-icons" aria-hidden="true">arrow_upward</i></button>
            <button type="button" class="btn-icon" data-action="down" aria-label="Move item down"${index === items.length - 1 ? ' disabled' : ''}><i class="material-icons" aria-hidden="true">arrow_downward</i></button>
            <button type="button" class="btn-icon" data-action="delete" aria-label="Delete item"><i class="material-icons" aria-hidden="true">delete</i></button>
          </div>
        </li>`).join('') : '<li class="lists-empty">Nothing here yet. Add the first item above.</li>'}
    </ul>`;
  bindListsWorkspace(list);
}

function bindListsWorkspace(list) {
  const workspace = document.getElementById('list-workspace-content');
  if (!workspace) return;
  workspace.querySelectorAll('input, select').forEach(control => {
    control.addEventListener('focusin', () => { listEditInProgress = true; });
    control.addEventListener('focusout', () => { listEditInProgress = false; });
  });
  document.getElementById('edit-list-form')?.addEventListener('submit', async event => {
    event.preventDefault();
    try {
      await listRequest(`api/lists/${encodeURIComponent(list.id)}`, { method: 'PUT', body: JSON.stringify({ name: document.getElementById('edit-list-name').value, icon: document.getElementById('edit-list-icon').value }) });
      await loadHouseholdLists();
    } catch (error) { setListsSyncStatus(`Save failed: ${error.message}`, true); }
  });
  document.getElementById('add-list-item-form')?.addEventListener('submit', async event => {
    event.preventDefault();
    const text = document.getElementById('list-item-text');
    const quantity = document.getElementById('list-item-quantity');
    try {
      await listRequest(`api/lists/${encodeURIComponent(list.id)}/items`, { method: 'POST', body: JSON.stringify({ text: text.value, quantity: quantity.value }) });
      text.value = '';
      quantity.value = '';
      await loadHouseholdLists();
      text.focus();
    } catch (error) { setListsSyncStatus(`Add failed: ${error.message}. Your text is still here.`, true); }
  });
  document.getElementById('delete-list-button')?.addEventListener('click', async () => {
    if (!(await requestAppConfirmation('Delete list?', `Delete ${list.name}?`, 'Delete'))) return;
    try {
      await listRequest(`api/lists/${encodeURIComponent(list.id)}`, { method: 'DELETE' });
      selectedListId = null;
      await loadHouseholdLists();
    } catch (error) { setListsSyncStatus(`Delete failed: ${error.message}`, true); }
  });
  document.getElementById('clear-checked-button')?.addEventListener('click', async () => {
    try {
      await listRequest(`api/lists/${encodeURIComponent(list.id)}/checked`, { method: 'DELETE' });
      await loadHouseholdLists();
    } catch (error) { setListsSyncStatus(`Clear failed: ${error.message}`, true); }
  });
  workspace.querySelector('#list-items')?.addEventListener('click', async event => {
    const button = event.target.closest('button[data-action]');
    const row = event.target.closest('.list-item');
    if (!button || !row) return;
    const itemId = row.dataset.itemId;
    const action = button.dataset.action;
    try {
      if (action === 'toggle') {
        const item = list.items.find(candidate => candidate.id === itemId);
        await listRequest(`api/lists/${encodeURIComponent(list.id)}/items/${encodeURIComponent(itemId)}`, { method: 'PUT', body: JSON.stringify({ checked: !item.checked, checkedBy: document.getElementById('list-checker')?.value || 'Household' }) });
      } else if (action === 'save') {
        await listRequest(`api/lists/${encodeURIComponent(list.id)}/items/${encodeURIComponent(itemId)}`, { method: 'PUT', body: JSON.stringify({ text: row.querySelector('.list-item-text-edit').value, quantity: row.querySelector('.list-item-quantity-edit').value }) });
      } else if (action === 'delete') {
        await listRequest(`api/lists/${encodeURIComponent(list.id)}/items/${encodeURIComponent(itemId)}`, { method: 'DELETE' });
      } else {
        const ordered = [...(list.items || [])].sort((a, b) => a.position - b.position).map(item => item.id);
        const from = ordered.indexOf(itemId);
        const to = action === 'up' ? from - 1 : from + 1;
        [ordered[from], ordered[to]] = [ordered[to], ordered[from]];
        await listRequest(`api/lists/${encodeURIComponent(list.id)}/items/reorder`, { method: 'POST', body: JSON.stringify({ orderedIds: ordered }) });
      }
      await loadHouseholdLists();
    } catch (error) { setListsSyncStatus(`${action === 'toggle' ? 'Update' : 'Save'} failed: ${error.message}`, true); }
  });
}

function initializeListsPage() {
  const frame = document.getElementById('lists-content');
  if (!frame || frame.dataset.listsInitialized === 'true') return;
  frame.dataset.listsInitialized = 'true';
  document.getElementById('lists-nav')?.addEventListener('click', event => {
    const button = event.target.closest('[data-list-id]');
    if (!button) return;
    selectedListId = button.dataset.listId;
    renderListsPage();
  });
  document.getElementById('new-list-form')?.addEventListener('submit', async event => {
    event.preventDefault();
    const name = document.getElementById('new-list-name');
    try {
      const list = await listRequest('api/lists', { method: 'POST', body: JSON.stringify({ name: name.value, type: document.getElementById('new-list-type').value, icon: 'checklist' }) });
      selectedListId = list.id;
      name.value = '';
      await loadHouseholdLists();
    } catch (error) { setListsSyncStatus(`Create failed: ${error.message}. Your name is still here.`, true); }
  });
  loadListPeople();
  loadHouseholdLists();
  if (!listsPollTimer) {
    listsPollTimer = window.setInterval(() => {
      if (!document.hidden && isListsPageVisible() && !listEditInProgress) loadHouseholdLists({ preserveEdit: true });
    }, 12000);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && isListsPageVisible() && !listEditInProgress) loadHouseholdLists({ preserveEdit: true });
    });
  }
}

function isPantryPageVisible() {
  const frame = document.getElementById('pantry-content');
  return Boolean(frame?.classList.contains('active-content'));
}

async function receiptRequest(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) }
  });
  const data = response.status === 204 ? null : await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data?.error || 'The receipt request could not be completed.');
  return data;
}

function initializePantryPage() {
  const frame = document.getElementById('pantry-content');
  if (!frame || frame.dataset.pantryInitialized === 'true') return;
  frame.dataset.pantryInitialized = 'true';

  const photoInput = document.getElementById('receipt-photo-input');
  const cropSelection = document.getElementById('receipt-crop-selection');
  const reviewContent = document.getElementById('receipt-review-content');

  photoInput?.addEventListener('change', async event => {
    const file = event.target.files?.[0];
    if (file) await openReceiptCrop(file);
    event.target.value = '';
  });
  document.getElementById('refresh-receipts')?.addEventListener('click', () => loadReceipts());
  document.getElementById('upload-cropped-receipt')?.addEventListener('click', uploadCroppedReceipt);
  document.getElementById('receipt-list')?.addEventListener('click', handleReceiptListClick);
  reviewContent?.addEventListener('input', handleReceiptReviewInput);
  reviewContent?.addEventListener('change', handleReceiptReviewInput);
  reviewContent?.addEventListener('click', handleReceiptReviewClick);
  reviewContent?.addEventListener('submit', handleReceiptReviewSubmit);

  cropSelection?.addEventListener('pointerdown', beginReceiptCropGesture);
  cropSelection?.addEventListener('pointermove', moveReceiptCropGesture);
  cropSelection?.addEventListener('pointerup', endReceiptCropGesture);
  cropSelection?.addEventListener('pointercancel', endReceiptCropGesture);
  document.getElementById('receipt-crop-modal')?.querySelectorAll('.modal-close, .modal-cancel').forEach(button => {
    button.addEventListener('click', clearReceiptCrop);
  });

  if (window.ResizeObserver) {
    receiptCropResizeObserver?.disconnect();
    receiptCropResizeObserver = new ResizeObserver(() => {
      if (receiptCropBitmap && document.getElementById('receipt-crop-modal')?.classList.contains('show')) {
        renderReceiptCropPreview();
      }
    });
    const stage = document.getElementById('receipt-crop-stage');
    if (stage) receiptCropResizeObserver.observe(stage);
  }

  if (!receiptVisibilityListenerAdded) {
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && isPantryPageVisible() && receiptRecords.some(receipt => ['queued', 'processing'].includes(receipt.status))) {
        loadReceipts();
      }
    });
    receiptVisibilityListenerAdded = true;
  }

  loadReceipts();
}

function receiptStatusDefinition(status) {
  return {
    queued: { label: 'Queued', className: 'is-queued' },
    processing: { label: 'Reading… (about 4 min)', className: 'is-processing' },
    review: { label: 'Needs review', className: 'is-review' },
    confirmed: { label: 'Confirmed', className: 'is-confirmed' },
    failed: { label: 'Failed — Retry', className: 'is-failed' }
  }[status] || { label: 'Unknown', className: 'is-failed' };
}

function formatReceiptMoney(value) {
  if (value === null || value === undefined || value === '') return '—';
  const amount = Number(value);
  return Number.isFinite(amount) ? `$${amount.toFixed(2)}` : '—';
}

function hasReceiptNumber(value) {
  return value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value));
}

function formatReceiptDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))) return value || 'Date not set';
  const date = new Date(`${value}T12:00:00`);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

function setReceiptPageStatus(message, isError = false) {
  const status = document.getElementById('receipt-page-status');
  if (!status) return;
  status.textContent = message;
  status.classList.toggle('is-error', isError);
}

async function loadReceipts() {
  const list = document.getElementById('receipt-list');
  if (!list) return;
  list.setAttribute('aria-busy', 'true');
  try {
    const receipts = await receiptRequest('api/receipts');
    receiptRecords = Array.isArray(receipts) ? receipts : [];
    renderReceiptList();
    const reading = receiptRecords.filter(receipt => ['queued', 'processing'].includes(receipt.status)).length;
    setReceiptPageStatus(reading ? `${reading} receipt${reading === 1 ? '' : 's'} waiting or being read.` : 'Receipts stay private on this device.');
  } catch (error) {
    list.innerHTML = `<div class="receipt-empty receipt-error"><i class="material-icons" aria-hidden="true">error_outline</i><span>${escapeHtml(error.message)}</span><button type="button" class="btn btn-secondary" data-reload-receipts>Try again</button></div>`;
    setReceiptPageStatus(error.message, true);
  } finally {
    list.setAttribute('aria-busy', 'false');
    updateReceiptPolling();
  }
}

function renderReceiptList() {
  const list = document.getElementById('receipt-list');
  if (!list) return;
  if (!receiptRecords.length) {
    list.innerHTML = '<div class="receipt-empty"><i class="material-icons" aria-hidden="true">receipt_long</i><strong>No receipts yet</strong><span>Scan one from a phone or choose a photo on the wall panel.</span></div>';
    return;
  }

  list.innerHTML = receiptRecords.map(receipt => {
    const status = receiptStatusDefinition(receipt.status);
    const id = escapeReceiptAttribute(receipt.id);
    const store = receipt.store || 'Store not set';
    const action = receipt.status === 'review'
      ? `<button type="button" class="btn btn-primary" data-review-receipt="${id}">Review</button>`
      : receipt.status === 'confirmed'
        ? `<button type="button" class="btn btn-secondary" data-export-receipt="${id}"><i class="material-icons" aria-hidden="true">download</i> CSV</button>`
        : '';
    const statusMarkup = receipt.status === 'failed'
      ? `<button type="button" class="receipt-status-chip ${status.className}" data-retry-receipt="${id}">${escapeHtml(status.label)}</button>`
      : `<span class="receipt-status-chip ${status.className}">${escapeHtml(status.label)}</span>`;
    const error = receipt.status === 'failed' && receipt.error
      ? `<p class="receipt-row-error">${escapeHtml(receipt.error)}</p>` : '';
    return `
      <article class="receipt-list-row">
        <div class="receipt-list-main">
          <strong>${escapeHtml(store)}</strong>
          <span>${escapeHtml(formatReceiptDate(receipt.date))}</span>
          ${error}
        </div>
        <div class="receipt-list-total"><span>Total</span><strong>${escapeHtml(formatReceiptMoney(receipt.total ?? receipt.subtotal))}</strong></div>
        <div class="receipt-list-status">${statusMarkup}</div>
        <div class="receipt-list-actions">${action}</div>
      </article>`;
  }).join('');
}

function updateReceiptPolling() {
  const needsPolling = receiptRecords.some(receipt => ['queued', 'processing'].includes(receipt.status));
  if (needsPolling && !receiptPollTimer) {
    receiptPollTimer = window.setInterval(() => {
      if (!document.hidden && isPantryPageVisible()) loadReceipts();
    }, 10000);
  } else if (!needsPolling && receiptPollTimer) {
    clearInterval(receiptPollTimer);
    receiptPollTimer = null;
  }
}

async function handleReceiptListClick(event) {
  if (event.target.closest('[data-reload-receipts]')) {
    await loadReceipts();
    return;
  }
  const review = event.target.closest('[data-review-receipt]');
  if (review) {
    await openReceiptReview(review.dataset.reviewReceipt);
    return;
  }
  const retry = event.target.closest('[data-retry-receipt]');
  if (retry) {
    retry.disabled = true;
    try {
      await receiptRequest(`api/receipts/${encodeURIComponent(retry.dataset.retryReceipt)}/retry`, { method: 'POST' });
      setReceiptPageStatus('Receipt queued again. Reading takes about 4 minutes.');
      await loadReceipts();
    } catch (error) {
      setReceiptPageStatus(error.message, true);
      retry.disabled = false;
    }
    return;
  }
  const exportButton = event.target.closest('[data-export-receipt]');
  if (exportButton) await exportReceiptCsv(exportButton.dataset.exportReceipt, exportButton);
}

async function decodeReceiptPhoto(file) {
  if ('createImageBitmap' in window) {
    try {
      return await createImageBitmap(file, { imageOrientation: 'from-image' });
    } catch (error) {
      console.warn('[WARN] EXIF-aware image decoding failed; using the browser image decoder.', error);
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.decoding = 'async';
    image.src = url;
    await image.decode();
    return image;
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function openReceiptCrop(file) {
  const errorBox = document.getElementById('receipt-crop-error');
  if (errorBox) errorBox.textContent = '';
  if (!file.type.startsWith('image/')) {
    setReceiptPageStatus('Choose a photo of a receipt.', true);
    return;
  }
  clearReceiptCrop();
  try {
    receiptCropBitmap = await decodeReceiptPhoto(file);
    receiptCropBounds = { x: 0, y: 0, width: 1, height: 1 };
    const modal = document.getElementById('receipt-crop-modal');
    modal?.classList.add('show');
    window.requestAnimationFrame(renderReceiptCropPreview);
  } catch (error) {
    setReceiptPageStatus(`This photo could not be opened: ${error.message}`, true);
  }
}

function receiptBitmapWidth() {
  return receiptCropBitmap?.width || receiptCropBitmap?.naturalWidth || 0;
}

function receiptBitmapHeight() {
  return receiptCropBitmap?.height || receiptCropBitmap?.naturalHeight || 0;
}

function renderReceiptCropPreview() {
  const canvas = document.getElementById('receipt-crop-canvas');
  const surface = document.getElementById('receipt-crop-surface');
  const stage = document.getElementById('receipt-crop-stage');
  if (!canvas || !surface || !stage || !receiptCropBitmap) return;
  const sourceWidth = receiptBitmapWidth();
  const sourceHeight = receiptBitmapHeight();
  const maxWidth = Math.max(1, stage.clientWidth - 56);
  const maxHeight = Math.max(180, Math.min(window.innerHeight * 0.48, 560));
  const scale = Math.min(maxWidth / sourceWidth, maxHeight / sourceHeight, 1);
  const width = Math.max(1, Math.round(sourceWidth * scale));
  const height = Math.max(1, Math.round(sourceHeight * scale));
  surface.style.width = `${width}px`;
  surface.style.height = `${height}px`;
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  context.clearRect(0, 0, width, height);
  context.drawImage(receiptCropBitmap, 0, 0, width, height);
  updateReceiptCropSelection();
}

function updateReceiptCropSelection() {
  const selection = document.getElementById('receipt-crop-selection');
  if (!selection) return;
  selection.style.left = `${receiptCropBounds.x * 100}%`;
  selection.style.top = `${receiptCropBounds.y * 100}%`;
  selection.style.width = `${receiptCropBounds.width * 100}%`;
  selection.style.height = `${receiptCropBounds.height * 100}%`;
}

function beginReceiptCropGesture(event) {
  if (event.button !== 0) return;
  const surface = document.getElementById('receipt-crop-surface');
  const selection = document.getElementById('receipt-crop-selection');
  if (!surface || !selection) return;
  const rect = surface.getBoundingClientRect();
  receiptCropGesture = {
    pointerId: event.pointerId,
    handle: event.target.closest('[data-crop-handle]')?.dataset.cropHandle || 'move',
    startX: event.clientX,
    startY: event.clientY,
    surfaceWidth: rect.width,
    surfaceHeight: rect.height,
    bounds: { ...receiptCropBounds }
  };
  selection.setPointerCapture(event.pointerId);
  event.preventDefault();
}

function moveReceiptCropGesture(event) {
  if (!receiptCropGesture || event.pointerId !== receiptCropGesture.pointerId) return;
  const { handle, bounds, surfaceWidth, surfaceHeight } = receiptCropGesture;
  const dx = (event.clientX - receiptCropGesture.startX) / surfaceWidth;
  const dy = (event.clientY - receiptCropGesture.startY) / surfaceHeight;
  const minWidth = Math.min(0.35, Math.max(0.08, 44 / surfaceWidth));
  const minHeight = Math.min(0.35, Math.max(0.08, 44 / surfaceHeight));
  let { x, y, width, height } = bounds;

  if (handle === 'move') {
    x = Math.min(1 - width, Math.max(0, bounds.x + dx));
    y = Math.min(1 - height, Math.max(0, bounds.y + dy));
  } else {
    if (handle.includes('w')) {
      const nextX = Math.min(bounds.x + bounds.width - minWidth, Math.max(0, bounds.x + dx));
      width = bounds.width + bounds.x - nextX;
      x = nextX;
    }
    if (handle.includes('e')) width = Math.min(1 - bounds.x, Math.max(minWidth, bounds.width + dx));
    if (handle.includes('n')) {
      const nextY = Math.min(bounds.y + bounds.height - minHeight, Math.max(0, bounds.y + dy));
      height = bounds.height + bounds.y - nextY;
      y = nextY;
    }
    if (handle.includes('s')) height = Math.min(1 - bounds.y, Math.max(minHeight, bounds.height + dy));
  }
  receiptCropBounds = { x, y, width, height };
  updateReceiptCropSelection();
  event.preventDefault();
}

function endReceiptCropGesture(event) {
  if (!receiptCropGesture || event.pointerId !== receiptCropGesture.pointerId) return;
  const selection = document.getElementById('receipt-crop-selection');
  if (selection?.hasPointerCapture(event.pointerId)) selection.releasePointerCapture(event.pointerId);
  receiptCropGesture = null;
}

function clearReceiptCrop() {
  if (receiptCropBitmap?.close) receiptCropBitmap.close();
  receiptCropBitmap = null;
  receiptCropGesture = null;
  receiptCropBounds = { x: 0, y: 0, width: 1, height: 1 };
  const canvas = document.getElementById('receipt-crop-canvas');
  if (canvas) {
    canvas.width = 1;
    canvas.height = 1;
  }
}

function canvasToJpeg(canvas) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('The cropped photo could not be encoded.')), 'image/jpeg', 0.85);
  });
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('The cropped photo could not be read.'));
    reader.readAsDataURL(blob);
  });
}

function setReceiptUploadProgress(message, percent = 0, isError = false) {
  const progress = document.getElementById('receipt-upload-progress');
  const messageElement = document.getElementById('receipt-upload-message');
  const bar = document.getElementById('receipt-progress-bar');
  if (!progress || !messageElement || !bar) return;
  progress.hidden = false;
  progress.classList.toggle('is-error', isError);
  messageElement.textContent = message;
  bar.style.transform = `scaleX(${Math.max(0, Math.min(100, percent)) / 100})`;
}

function uploadReceiptImage(image) {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    receiptUploadRequest = request;
    request.open('POST', 'api/receipts');
    request.setRequestHeader('Content-Type', 'application/json');
    request.upload.addEventListener('progress', event => {
      const percent = event.lengthComputable ? Math.round((event.loaded / event.total) * 100) : 0;
      setReceiptUploadProgress(event.lengthComputable ? `Uploading receipt… ${percent}%` : 'Uploading receipt…', percent);
    });
    request.addEventListener('load', () => {
      receiptUploadRequest = null;
      let data = {};
      try { data = JSON.parse(request.responseText || '{}'); } catch (error) { /* handled below */ }
      if (request.status >= 200 && request.status < 300) resolve(data);
      else reject(new Error(data.error || 'The receipt could not be uploaded.'));
    });
    request.addEventListener('error', () => {
      receiptUploadRequest = null;
      reject(new Error('The receipt upload lost its connection. Try again.'));
    });
    request.send(JSON.stringify({ image }));
  });
}

async function uploadCroppedReceipt() {
  const button = document.getElementById('upload-cropped-receipt');
  const errorBox = document.getElementById('receipt-crop-error');
  if (!receiptCropBitmap || !button) return;
  button.disabled = true;
  if (errorBox) errorBox.textContent = '';
  try {
    setReceiptUploadProgress('Preparing cropped photo…', 2);
    const sourceWidth = receiptBitmapWidth();
    const sourceHeight = receiptBitmapHeight();
    const sourceX = Math.round(receiptCropBounds.x * sourceWidth);
    const sourceY = Math.round(receiptCropBounds.y * sourceHeight);
    const cropWidth = Math.max(1, Math.round(receiptCropBounds.width * sourceWidth));
    const cropHeight = Math.max(1, Math.round(receiptCropBounds.height * sourceHeight));
    const scale = Math.min(1, 2000 / Math.max(cropWidth, cropHeight));
    const output = document.createElement('canvas');
    output.width = Math.max(1, Math.round(cropWidth * scale));
    output.height = Math.max(1, Math.round(cropHeight * scale));
    output.getContext('2d').drawImage(
      receiptCropBitmap,
      sourceX, sourceY, cropWidth, cropHeight,
      0, 0, output.width, output.height
    );
    const jpeg = await canvasToJpeg(output);
    const image = await blobToDataUrl(jpeg);
    document.getElementById('receipt-crop-modal')?.classList.remove('show');
    clearReceiptCrop();
    await uploadReceiptImage(image);
    setReceiptUploadProgress('Uploaded — queued for reading (about 4 minutes).', 100);
    setReceiptPageStatus('Receipt queued. Reading takes about 4 minutes.');
    await loadReceipts();
  } catch (error) {
    setReceiptUploadProgress(error.message, 0, true);
    if (document.getElementById('receipt-crop-modal')?.classList.contains('show') && errorBox) errorBox.textContent = error.message;
  } finally {
    button.disabled = false;
  }
}

function escapeReceiptAttribute(value) {
  return escapeHtml(value).replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function receiptCategoryOptions(selectedCategory) {
  const selected = RECEIPT_CATEGORIES.includes(selectedCategory) ? selectedCategory : 'other';
  return RECEIPT_CATEGORIES.map(category => `<option value="${escapeReceiptAttribute(category)}"${category === selected ? ' selected' : ''}>${escapeHtml(category.charAt(0).toUpperCase() + category.slice(1))}</option>`).join('');
}

const RECEIPT_FLAG_LABELS = {
  quantity_reset_without_receipt_evidence: 'Quantity set to 1',
  quantity_from_weight: 'Weighed item',
  quantity_from_multi_buy: 'Multi-buy',
  quantity_from_unit_price: 'Weight worked out from the price',
  manually_added: 'Added by you',
  restored: 'Restored',
  added_from_reconciliation: 'Added to make the receipt add up'
};

function humanizeReceiptFlag(flag) {
  return RECEIPT_FLAG_LABELS[flag] ||
    String(flag || '').replace(/_/g, ' ').replace(/^./, character => character.toUpperCase());
}

// When the gap between the rows and the printed subtotal is exactly a repeat of a
// line the reader counted more than once, it almost always merged identical printed
// lines (seen on a real ALDI receipt: two "Pineapples" lines became one row). Offer
// the fix as one tap rather than asking someone to type a row on a touchscreen.
function findReceiptMergeHints(reconciliation) {
  const difference = Number(reconciliation.difference);
  if (!(difference > 0.009)) return [];
  const hints = [];
  const seen = new Set();
  (activeReceiptReview?.rows || []).forEach((row, index) => {
    const counted = Number(row.modelQuantity);
    if (row.include === false || !(counted > 1)) return;
    if (Math.abs((Number(row.price) || 0) * (counted - 1) - difference) >= 0.011) return;
    const label = row.name || row.printed || 'This item';
    if (seen.has(label)) return;
    seen.add(label);
    hints.push({ index, label, counted, missing: counted - 1, price: Number(row.price) || 0 });
  });
  return hints;
}

async function openReceiptReview(id) {
  setReceiptPageStatus('Opening receipt…');
  try {
    const receipt = await receiptRequest(`api/receipts/${encodeURIComponent(id)}`);
    if (receipt.status !== 'review') {
      setReceiptPageStatus('This receipt is not ready for review yet.', true);
      await loadReceipts();
      return;
    }
    activeReceiptReview = JSON.parse(JSON.stringify(receipt));
    renderReceiptReview();
    document.getElementById('receipt-review-modal')?.classList.add('show');
    setReceiptPageStatus('Review the receipt, then confirm it.');
  } catch (error) {
    setReceiptPageStatus(error.message, true);
  }
}

function renderReceiptReviewRow(row, index) {
  const printed = row._isNew && !row.printed ? 'New row — its name will become the printed text.' : row.printed;
  const remembered = row.remembered ? '<span class="receipt-remembered-badge">Remembered</span>' : '';
  const flags = Array.isArray(row.flags) && row.flags.length
    ? `<div class="receipt-row-flags">${row.flags.map(flag => `<span>${escapeHtml(humanizeReceiptFlag(flag))}</span>`).join('')}</div>` : '';
  return `
    <article class="receipt-review-row" data-receipt-row-index="${escapeReceiptAttribute(index)}">
      <div class="receipt-row-heading">
        <label class="receipt-include-toggle" for="receipt-include-${escapeReceiptAttribute(index)}">
          <input id="receipt-include-${escapeReceiptAttribute(index)}" type="checkbox" data-receipt-field="include"${row.include === false ? '' : ' checked'}>
          <span>Include</span>
        </label>
        <button type="button" class="btn btn-secondary receipt-remove-row" data-remove-receipt-row="${escapeReceiptAttribute(index)}">
          <i class="material-icons" aria-hidden="true">remove_circle_outline</i>
          Remove
        </button>
      </div>
      <div class="receipt-printed-text"><span>Printed</span><strong>${escapeHtml(printed || '')}</strong>${remembered}</div>
      <div class="receipt-row-fields">
        <label class="receipt-field receipt-field-name"><span>Name</span><input type="text" data-receipt-field="name" maxlength="300" value="${escapeReceiptAttribute(row.name || '')}" required></label>
        <label class="receipt-field"><span>Quantity</span><input type="number" data-receipt-field="quantity" min="0.01" max="100000" step="0.01" inputmode="decimal" value="${escapeReceiptAttribute(row.quantity ?? 1)}" required></label>
        <label class="receipt-field"><span>Unit</span><input type="text" data-receipt-field="unit" maxlength="30" value="${escapeReceiptAttribute(row.unit || 'each')}" required></label>
        <label class="receipt-field"><span>Price</span><input type="number" data-receipt-field="price" min="0" max="1000000" step="0.01" inputmode="decimal" value="${escapeReceiptAttribute(row.price ?? 0)}" required></label>
        <label class="receipt-field receipt-field-category"><span>Category</span><select data-receipt-field="category">${receiptCategoryOptions(row.category)}</select></label>
      </div>
      ${flags}
    </article>`;
}

function renderDroppedReceiptLines() {
  const dropped = Array.isArray(activeReceiptReview?.dropped) ? activeReceiptReview.dropped : [];
  if (!dropped.length) return '';
  return `
    <details class="receipt-dropped-lines">
      <summary>Dropped lines (${escapeHtml(dropped.length)})</summary>
      <p>The reader removed these as payment, tax, total, or weight lines. Restore any real item.</p>
      <div class="receipt-dropped-list">
        ${dropped.map((line, index) => `
          <div class="receipt-dropped-row">
            <div><strong>${escapeHtml(line.printed || 'Unlabeled line')}</strong><span>${escapeHtml(line.reason || 'Removed by the reader')}${hasReceiptNumber(line.price) ? ` · ${escapeHtml(formatReceiptMoney(line.price))}` : ''}</span></div>
            <button type="button" class="btn btn-secondary" data-restore-receipt-line="${escapeReceiptAttribute(index)}">Restore</button>
          </div>`).join('')}
      </div>
    </details>`;
}

function renderReceiptReview() {
  const content = document.getElementById('receipt-review-content');
  if (!content || !activeReceiptReview) return;
  content.innerHTML = `
    <form id="receipt-review-form">
      <div id="receipt-reconciliation" class="receipt-reconciliation" role="status" aria-live="polite"></div>
      <div class="receipt-document-fields">
        <label class="receipt-field"><span>Store</span><input id="receipt-review-store" type="text" maxlength="120" value="${escapeReceiptAttribute(activeReceiptReview.store || '')}" placeholder="Store name"></label>
        <label class="receipt-field"><span>Date</span><input id="receipt-review-date" type="date" value="${escapeReceiptAttribute(activeReceiptReview.date || '')}" required></label>
        <div class="receipt-review-total"><span>Receipt total</span><strong>${escapeHtml(formatReceiptMoney(activeReceiptReview.total ?? activeReceiptReview.subtotal))}</strong></div>
      </div>
      <div class="receipt-review-toolbar">
        <div id="receipt-review-summary"></div>
        <button type="button" class="btn btn-secondary" data-add-receipt-row><i class="material-icons" aria-hidden="true">add</i> Add row</button>
      </div>
      <div id="receipt-review-rows" class="receipt-review-rows">
        ${(activeReceiptReview.rows || []).map(renderReceiptReviewRow).join('')}
      </div>
      ${renderDroppedReceiptLines()}
      <div id="receipt-review-status" class="receipt-review-status" role="status" aria-live="polite"></div>
      <p class="receipt-photo-note">The photo is deleted when you confirm.</p>
      <div class="receipt-review-actions">
        <button type="button" class="btn btn-danger" data-delete-receipt><i class="material-icons" aria-hidden="true">delete</i> Delete receipt</button>
        <div>
          <button type="button" class="btn btn-secondary" data-save-receipt>Save changes</button>
          <button type="button" class="btn btn-secondary" data-export-current-receipt><i class="material-icons" aria-hidden="true">download</i> Export CSV</button>
          <button type="submit" class="btn btn-primary"><i class="material-icons" aria-hidden="true">check_circle</i> Confirm</button>
        </div>
      </div>
    </form>`;
  // Always recompute from the current rows: after add, remove, restore or the one-tap
  // fix, the stored reconciliation is stale until the next save.
  updateReceiptReconciliation();
}

function readReceiptReviewRows() {
  if (!activeReceiptReview) return;
  document.querySelectorAll('#receipt-review-rows .receipt-review-row').forEach(card => {
    const index = Number(card.dataset.receiptRowIndex);
    const row = activeReceiptReview.rows[index];
    if (!row) return;
    row.include = card.querySelector('[data-receipt-field="include"]')?.checked !== false;
    row.name = card.querySelector('[data-receipt-field="name"]')?.value || '';
    row.quantity = Number(card.querySelector('[data-receipt-field="quantity"]')?.value);
    row.unit = card.querySelector('[data-receipt-field="unit"]')?.value || '';
    row.price = Number(card.querySelector('[data-receipt-field="price"]')?.value);
    row.category = card.querySelector('[data-receipt-field="category"]')?.value || 'other';
  });
  const store = document.getElementById('receipt-review-store');
  const date = document.getElementById('receipt-review-date');
  if (store) activeReceiptReview.store = store.value;
  if (date) activeReceiptReview.date = date.value;
}

function calculateReceiptReviewReconciliation() {
  const rows = (activeReceiptReview?.rows || []).filter(row => row.include !== false);
  const rowsTotal = Math.round((rows.reduce((sum, row) => sum + (Number(row.price) || 0), 0) + Number.EPSILON) * 100) / 100;
  const subtotal = hasReceiptNumber(activeReceiptReview?.subtotal) ? Number(activeReceiptReview.subtotal) : null;
  const itemsPrinted = Number.isInteger(activeReceiptReview?.itemsPrinted) ? activeReceiptReview.itemsPrinted : null;
  const difference = subtotal === null ? null : Math.round(((subtotal - rowsTotal) + Number.EPSILON) * 100) / 100;
  return {
    status: subtotal !== null && Math.abs(difference) < 0.01 && (itemsPrinted === null || itemsPrinted === rows.length) ? 'ok' : 'mismatch',
    rowsTotal,
    subtotal,
    difference,
    count: rows.length,
    itemsPrinted,
    countDifference: itemsPrinted === null ? null : itemsPrinted - rows.length
  };
}

function updateReceiptReconciliation(reconciliation = calculateReceiptReviewReconciliation()) {
  const banner = document.getElementById('receipt-reconciliation');
  const summary = document.getElementById('receipt-review-summary');
  if (!banner || !summary) return;
  const itemLabel = `${reconciliation.count} item${reconciliation.count === 1 ? '' : 's'}`;
  let message;
  if (reconciliation.status === 'ok') {
    message = `${itemLabel} · ${formatReceiptMoney(reconciliation.rowsTotal)} — matches the receipt`;
  } else if (reconciliation.subtotal !== null && Number.isFinite(Number(reconciliation.subtotal))) {
    const difference = Number(reconciliation.difference) || 0;
    const issue = difference >= 0
      ? `${formatReceiptMoney(Math.abs(difference))} is missing. Check for skipped lines.`
      : `${formatReceiptMoney(Math.abs(difference))} is over. Check for duplicate or incorrect prices.`;
    message = `These rows add up to ${formatReceiptMoney(reconciliation.rowsTotal)} but the receipt says ${formatReceiptMoney(reconciliation.subtotal)} — ${issue}`;
  } else {
    message = `These rows add up to ${formatReceiptMoney(reconciliation.rowsTotal)}. The receipt subtotal was not detected, so check every line.`;
  }
  if (reconciliation.itemsPrinted !== null && reconciliation.countDifference !== 0) {
    message += ` ${reconciliation.count} rows are included; the receipt says ${reconciliation.itemsPrinted} items.`;
  }
  banner.textContent = message;
  let hintBox = document.getElementById('receipt-merge-hints');
  if (!hintBox) {
    hintBox = document.createElement('div');
    hintBox.id = 'receipt-merge-hints';
    hintBox.className = 'receipt-merge-hints';
    banner.insertAdjacentElement('afterend', hintBox);
  }
  const hints = reconciliation.status === 'ok' ? [] : findReceiptMergeHints(reconciliation);
  hintBox.hidden = hints.length === 0;
  hintBox.innerHTML = hints.map(hint => `
    <div class="receipt-merge-hint">
      <span>${escapeHtml(hint.label)} may be on the receipt ${hint.counted} times — the reader counted ${hint.counted} but listed it once.</span>
      <button type="button" class="btn btn-secondary" data-duplicate-receipt-row="${hint.index}">
        <i class="material-icons" aria-hidden="true">add</i> Add ${hint.missing === 1 ? 'another' : hint.missing + ' more'} ${escapeHtml(hint.label)}
      </button>
    </div>`).join('');
  banner.classList.toggle('is-match', reconciliation.status === 'ok');
  banner.classList.toggle('needs-attention', reconciliation.status !== 'ok');
  summary.textContent = `${itemLabel} included · ${formatReceiptMoney(reconciliation.rowsTotal)} row total`;
}

function handleReceiptReviewInput() {
  readReceiptReviewRows();
  updateReceiptReconciliation();
}

async function handleReceiptReviewClick(event) {
  const duplicate = event.target.closest('[data-duplicate-receipt-row]');
  if (duplicate) {
    readReceiptReviewRows();
    const index = Number(duplicate.dataset.duplicateReceiptRow);
    const source = activeReceiptReview.rows[index];
    if (!source) return;
    const copies = Math.max(1, Number(source.modelQuantity) - 1);
    const added = Array.from({ length: copies }, (_, n) => ({
      ...source,
      id: `dup-${Date.now()}-${n}`,
      modelQuantity: 1,
      flags: ['added_from_reconciliation'],
      _isNew: true
    }));
    source.modelQuantity = 1;
    activeReceiptReview.rows.splice(index + 1, 0, ...added);
    renderReceiptReview();
    return;
  }
  const remove = event.target.closest('[data-remove-receipt-row]');
  if (remove) {
    readReceiptReviewRows();
    activeReceiptReview.rows.splice(Number(remove.dataset.removeReceiptRow), 1);
    renderReceiptReview();
    return;
  }
  if (event.target.closest('[data-add-receipt-row]')) {
    readReceiptReviewRows();
    activeReceiptReview.rows.push({
      id: `new-${Date.now()}`,
      printed: '',
      name: '',
      category: 'other',
      quantity: 1,
      unit: 'each',
      price: 0,
      include: true,
      remembered: false,
      flags: ['manually_added'],
      _isNew: true
    });
    renderReceiptReview();
    document.querySelector('#receipt-review-rows .receipt-review-row:last-child [data-receipt-field="name"]')?.focus();
    return;
  }
  const restore = event.target.closest('[data-restore-receipt-line]');
  if (restore) {
    readReceiptReviewRows();
    const line = activeReceiptReview.dropped?.[Number(restore.dataset.restoreReceiptLine)];
    if (!line) return;
    activeReceiptReview.rows.push({
      id: `restored-${Date.now()}`,
      printed: line.printed || '',
      name: line.printed || '',
      category: 'other',
      quantity: 1,
      unit: 'each',
      price: Number(line.price) || 0,
      include: true,
      remembered: false,
      flags: ['restored'],
      _isNew: true
    });
    renderReceiptReview();
    const restoredCard = document.querySelector('#receipt-review-rows .receipt-review-row:last-child');
    restoredCard?.scrollIntoView({ block: 'nearest' });
    return;
  }
  const saveButton = event.target.closest('[data-save-receipt]');
  if (saveButton) {
    await saveActiveReceiptReview(saveButton, true);
    return;
  }
  const exportButton = event.target.closest('[data-export-current-receipt]');
  if (exportButton) {
    const saved = await saveActiveReceiptReview(exportButton, false);
    if (saved) await exportReceiptCsv(activeReceiptReview.id, exportButton);
    return;
  }
  if (event.target.closest('[data-delete-receipt]')) await deleteActiveReceipt();
}

async function handleReceiptReviewSubmit(event) {
  if (event.target.id !== 'receipt-review-form') return;
  event.preventDefault();
  const submit = event.submitter || event.target.querySelector('[type="submit"]');
  const saved = await saveActiveReceiptReview(submit, false);
  if (!saved) return;
  setReceiptReviewStatus('Confirming receipt…');
  try {
    await receiptRequest(`api/receipts/${encodeURIComponent(activeReceiptReview.id)}/confirm`, { method: 'POST' });
    document.getElementById('receipt-review-modal')?.classList.remove('show');
    activeReceiptReview = null;
    setReceiptPageStatus('Receipt confirmed. Its photo has been deleted.');
    await loadReceipts();
  } catch (error) {
    setReceiptReviewStatus(error.message, true);
  } finally {
    if (submit) submit.disabled = false;
  }
}

function receiptReviewPayload() {
  readReceiptReviewRows();
  const rows = activeReceiptReview.rows.map(row => {
    const result = {
      printed: row.printed || row.name,
      name: row.name.trim(),
      category: RECEIPT_CATEGORIES.includes(row.category) ? row.category : 'other',
      quantity: Number(row.quantity),
      unit: row.unit.trim(),
      price: Number(row.price),
      include: row.include !== false
    };
    if (!row._isNew) result.id = row.id;
    return result;
  });
  return { store: activeReceiptReview.store.trim(), date: activeReceiptReview.date, rows };
}

function setReceiptReviewStatus(message, isError = false) {
  const status = document.getElementById('receipt-review-status');
  if (!status) return;
  status.textContent = message;
  status.classList.toggle('is-error', isError);
}

async function saveActiveReceiptReview(button, rerender) {
  if (!activeReceiptReview) return false;
  const form = document.getElementById('receipt-review-form');
  if (form && !form.reportValidity()) return false;
  if (button) button.disabled = true;
  setReceiptReviewStatus('Saving corrections…');
  try {
    const saved = await receiptRequest(`api/receipts/${encodeURIComponent(activeReceiptReview.id)}`, {
      method: 'PUT',
      body: JSON.stringify(receiptReviewPayload())
    });
    activeReceiptReview = JSON.parse(JSON.stringify(saved));
    if (rerender) {
      renderReceiptReview();
      setReceiptReviewStatus('Changes saved.');
    }
    return true;
  } catch (error) {
    setReceiptReviewStatus(error.message, true);
    return false;
  } finally {
    if (button) button.disabled = false;
  }
}

async function exportReceiptCsv(id, button) {
  if (button) button.disabled = true;
  try {
    const response = await fetch(`api/receipts/${encodeURIComponent(id)}/csv`);
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw new Error(data.error || 'The CSV could not be exported.');
    }
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `receipt-${id}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    if (activeReceiptReview?.id === id) setReceiptReviewStatus('CSV exported.');
    else setReceiptPageStatus('CSV exported.');
  } catch (error) {
    if (activeReceiptReview?.id === id) setReceiptReviewStatus(error.message, true);
    else setReceiptPageStatus(error.message, true);
  } finally {
    if (button) button.disabled = false;
  }
}

async function deleteActiveReceipt() {
  if (!activeReceiptReview) return;
  const confirmed = await requestAppConfirmation(
    'Delete receipt?',
    'This deletes the receipt and its photo. This cannot be undone.',
    'Delete receipt'
  );
  if (!confirmed) return;
  setReceiptReviewStatus('Deleting receipt…');
  try {
    await receiptRequest(`api/receipts/${encodeURIComponent(activeReceiptReview.id)}`, { method: 'DELETE' });
    document.getElementById('receipt-review-modal')?.classList.remove('show');
    activeReceiptReview = null;
    setReceiptPageStatus('Receipt deleted.');
    await loadReceipts();
  } catch (error) {
    setReceiptReviewStatus(error.message, true);
  }
}

async function initializeReceiptReaderSettings() {
  const form = document.getElementById('receipt-reader-settings-form');
  const testButton = document.getElementById('test-receipt-reader');
  if (!form || form.dataset.initialized === 'true') return;
  form.dataset.initialized = 'true';
  form.addEventListener('submit', async event => {
    event.preventDefault();
    await saveReceiptReaderSettings(true);
  });
  testButton?.addEventListener('click', testReceiptReaderConnection);
  await loadReceiptReaderSettings();
}

function setReceiptReaderSettingsStatus(message, state = '') {
  const status = document.getElementById('receipt-reader-settings-status');
  if (!status) return;
  status.textContent = message;
  status.classList.toggle('is-error', state === 'error');
  status.classList.toggle('is-success', state === 'success');
}

async function loadReceiptReaderSettings() {
  try {
    const settings = await receiptRequest('api/receipt-settings');
    const url = document.getElementById('receipt-model-url');
    const model = document.getElementById('receipt-model-name');
    if (url) url.value = settings.url || '';
    if (model) model.value = settings.model || '';
    setReceiptReaderSettingsStatus('Receipt reader settings loaded.');
  } catch (error) {
    setReceiptReaderSettingsStatus(error.message, 'error');
  }
}

async function saveReceiptReaderSettings(announce) {
  const form = document.getElementById('receipt-reader-settings-form');
  if (!form?.reportValidity()) return null;
  const submitButtons = form.querySelectorAll('button');
  submitButtons.forEach(button => { button.disabled = true; });
  if (announce) setReceiptReaderSettingsStatus('Saving receipt reader…');
  try {
    const settings = await receiptRequest('api/receipt-settings', {
      method: 'PUT',
      body: JSON.stringify({
        url: document.getElementById('receipt-model-url').value,
        model: document.getElementById('receipt-model-name').value
      })
    });
    if (announce) setReceiptReaderSettingsStatus('Receipt reader settings saved.', 'success');
    return settings;
  } catch (error) {
    setReceiptReaderSettingsStatus(error.message, 'error');
    return null;
  } finally {
    submitButtons.forEach(button => { button.disabled = false; });
  }
}

async function testReceiptReaderConnection() {
  const button = document.getElementById('test-receipt-reader');
  const url = document.getElementById('receipt-model-url')?.value || 'the configured address';
  const model = document.getElementById('receipt-model-name')?.value || 'the configured model';
  const saved = await saveReceiptReaderSettings(false);
  if (!saved) return;
  if (button) button.disabled = true;
  setReceiptReaderSettingsStatus(`Connecting to ${url}…`);
  try {
    const result = await receiptRequest('api/receipt-settings/test', { method: 'POST' });
    if (result.present) setReceiptReaderSettingsStatus(`Connected — ${result.model} is installed`, 'success');
    else setReceiptReaderSettingsStatus(`Connected, but ${result.model || model} is not installed.`, 'error');
  } catch (error) {
    setReceiptReaderSettingsStatus(`Can't reach the model at ${url}. ${error.message}`, 'error');
  } finally {
    if (button) button.disabled = false;
  }
}

async function getDefaultGroceryList() {
  const lists = await listRequest('api/lists');
  const grocery = lists.find(list => list.type === 'grocery') || lists.find(list => list.name.toLowerCase() === 'grocery');
  if (!grocery) throw new Error('No grocery list is available');
  return grocery;
}

function showGroceryListError(message) {
  const items = document.getElementById('grocery-items-list');
  if (items) items.insertAdjacentHTML('afterbegin', `<li class="lists-error">${escapeHtml(message)}</li>`);
}

async function loadGroceryList() {
  const items = document.getElementById('grocery-items-list');
  if (!items) return;
  try {
    const grocery = await getDefaultGroceryList();
    const orderedItems = [...(grocery.items || [])].sort((a, b) => a.position - b.position);
    items.innerHTML = orderedItems.length ? orderedItems.map(item => `<li class="grocery-live-item${item.checked ? ' is-checked' : ''}" data-item-id="${escapeHtml(item.id)}"><button type="button" class="btn-icon grocery-toggle" aria-label="${item.checked ? 'Mark incomplete' : 'Mark complete'}"><i class="material-icons" aria-hidden="true">${item.checked ? 'check_circle' : 'radio_button_unchecked'}</i></button><span>${escapeHtml(item.text)}${item.quantity ? ` <small>${escapeHtml(item.quantity)}</small>` : ''}</span><button type="button" class="btn-icon grocery-delete" aria-label="Delete ${escapeHtml(item.text)}"><i class="material-icons" aria-hidden="true">delete</i></button></li>`).join('') : '<li class="lists-empty">No grocery items yet.</li>';
    items.onclick = async event => {
      const row = event.target.closest('[data-item-id]');
      if (!row) return;
      try {
        if (event.target.closest('.grocery-toggle')) {
          const item = grocery.items.find(candidate => candidate.id === row.dataset.itemId);
          await listRequest(`api/lists/${encodeURIComponent(grocery.id)}/items/${encodeURIComponent(item.id)}`, { method: 'PUT', body: JSON.stringify({ checked: !item.checked, checkedBy: 'Household' }) });
        } else if (event.target.closest('.grocery-delete')) {
          await listRequest(`api/lists/${encodeURIComponent(grocery.id)}/items/${encodeURIComponent(row.dataset.itemId)}`, { method: 'DELETE' });
        } else return;
        await loadGroceryList();
      } catch (error) { showGroceryListError(`Sync failed: ${error.message}`); }
    };
  } catch (error) { items.innerHTML = `<li class="lists-error">${escapeHtml(error.message)}</li>`; }
}

async function screenTimeRequest(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(adminSession?.token ? { 'X-Daylight-Admin': adminSession.token } : {}),
      ...(options.headers || {})
    }
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 403 && data.error === 'Parent session is not valid') clearAdminSession();
    const error = new Error(data.error || 'Screen time could not be updated');
    error.status = response.status;
    error.data = data;
    throw error;
  }
  return data;
}

function hasActiveAdminSession() {
  return Boolean(adminSession?.token && Date.parse(adminSession.expiresAt) > Date.now());
}

function setAdminSession(session) {
  adminSession = session?.token ? { ...session } : null;
  renderAdminSessionChip();
  if (adminSessionTimer) window.clearTimeout(adminSessionTimer);
  adminSessionTimer = null;
  if (hasActiveAdminSession()) {
    adminSessionTimer = window.setTimeout(clearAdminSession, Math.max(0, Date.parse(adminSession.expiresAt) - Date.now()));
  }
}

function touchAdminSession() {
  if (!hasActiveAdminSession()) return;
  adminSession.expiresAt = new Date(Date.now() + 5 * 60 * 1000).toISOString();
  setAdminSession(adminSession);
}

function clearAdminSession() {
  adminSession = null;
  if (adminSessionTimer) window.clearTimeout(adminSessionTimer);
  adminSessionTimer = null;
  renderAdminSessionChip();
}

function renderAdminSessionChip() {
  const chip = document.getElementById('admin-session-chip');
  if (!chip) return;
  chip.hidden = !hasActiveAdminSession();
}

async function lockAdminSession() {
  const token = adminSession?.token;
  clearAdminSession();
  if (!token) return;
  try {
    await fetch('api/admin/lock', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Daylight-Admin': token },
      body: '{}'
    });
  } catch (error) {
    console.warn('[WARN] Parent session could not be closed on the server:', error);
  }
}

async function loadParentCheckContext() {
  screenTimeSettingsSnapshot = await screenTimeRequest('api/screen-time');
  return screenTimeSettingsSnapshot;
}

async function requestAdminAuthorization({ title = 'Parent check', prompt = 'Enter the parent PIN to continue.', optionsHtml = '', onAuthorized }) {
  if (hasActiveAdminSession()) {
    try {
      return await onAuthorized();
    } catch (error) {
      if (error.status !== 403 || error.message !== 'Parent session is not valid') {
        return showAppNotice('Action could not be completed', error.message);
      }
      clearAdminSession();
    }
  }
  let context;
  try {
    context = await loadParentCheckContext();
  } catch (error) {
    return showAppNotice('Parent check unavailable', error.message);
  }
  openParentCheckSheet({
    mode: 'authorize',
    stage: context.settings.pinSet ? 'current' : 'new',
    title: context.settings.pinSet ? title : 'Create a parent PIN',
    prompt,
    optionsHtml,
    onAuthorized
  });
}

function openParentCheckSheet(flow) {
  stopParentCheckCamera();
  parentCheckFlow = { ...flow, newPin: null, settled: false, faceSubmitting: false };
  parentCheckPin = '';
  const modal = document.getElementById('parent-check-modal');
  const options = document.getElementById('parent-check-options');
  document.getElementById('parent-check-title').textContent = flow.title || 'Parent check';
  document.getElementById('parent-check-error').textContent = '';
  options.innerHTML = flow.optionsHtml || '';
  updateParentCheckPrompt();
  updateParentCheckDisplay();
  modal.classList.add('show');
  if (flow.stage === 'current') void startParentCheckCamera();
}

function updateParentCheckPrompt() {
  const message = document.getElementById('parent-check-message');
  if (!message || !parentCheckFlow) return;
  if (parentCheckFlow.stage === 'current') message.textContent = parentCheckFlow.prompt || 'Enter the parent PIN to continue.';
  else if (parentCheckFlow.stage === 'new') message.textContent = 'Choose a new 4–8 digit parent PIN.';
  else message.textContent = 'Enter the new PIN again.';
}

function updateParentCheckDisplay() {
  const display = document.getElementById('parent-check-display');
  const submit = document.getElementById('parent-check-submit');
  if (!display || !submit) return;
  display.textContent = parentCheckPin ? '● '.repeat(parentCheckPin.length).trim() : '○ ○ ○ ○';
  display.setAttribute('aria-label', parentCheckPin ? `${parentCheckPin.length} PIN digits entered` : 'PIN is empty');
  submit.disabled = parentCheckPin.length < 4;
}

function setupParentCheckUi() {
  const keypad = document.getElementById('parent-check-keypad');
  if (!keypad || keypad.dataset.bound === 'true') return;
  keypad.dataset.bound = 'true';
  keypad.addEventListener('click', event => {
    const key = event.target.closest('[data-pin-key]')?.dataset.pinKey;
    const action = event.target.closest('[data-pin-action]')?.dataset.pinAction;
    if (key && parentCheckPin.length < 8) parentCheckPin += key;
    if (action === 'clear') parentCheckPin = '';
    if (action === 'backspace') parentCheckPin = parentCheckPin.slice(0, -1);
    updateParentCheckDisplay();
  });
  document.getElementById('parent-check-submit')?.addEventListener('click', submitParentCheckPin);
  document.getElementById('parent-check-options')?.addEventListener('click', event => {
    const option = event.target.closest('[data-grant-minutes]');
    if (!option) return;
    selectedGrantMinutes = Number(option.dataset.grantMinutes);
    option.parentElement.querySelectorAll('[data-grant-minutes]').forEach(button => button.classList.toggle('selected', button === option));
  });
  document.getElementById('admin-session-chip')?.addEventListener('click', lockAdminSession);
  renderAdminSessionChip();
}

async function submitParentCheckPin() {
  const flow = parentCheckFlow;
  if (!flow || flow.settled || parentCheckPin.length < 4) return;
  const submit = document.getElementById('parent-check-submit');
  const errorBox = document.getElementById('parent-check-error');
  submit.disabled = true;
  errorBox.textContent = '';
  try {
    if (flow.stage === 'current') {
      const session = await screenTimeRequest('api/admin/unlock', {
        method: 'POST', body: JSON.stringify({ pin: parentCheckPin })
      });
      setAdminSession(session);
      return finishParentCheckAuthorization();
    }
    if (flow.stage === 'new') {
      flow.newPin = parentCheckPin;
      flow.stage = 'confirm';
      parentCheckPin = '';
      updateParentCheckPrompt();
      updateParentCheckDisplay();
      return;
    }
    if (parentCheckPin !== flow.newPin) {
      errorBox.textContent = 'Those PINs do not match. Enter the new PIN again.';
      parentCheckPin = '';
      updateParentCheckDisplay();
      return;
    }
    await screenTimeRequest('api/screen-time/pin', {
      method: 'PUT', body: JSON.stringify({ newPin: flow.newPin })
    });
    clearAdminSession();
    const session = await screenTimeRequest('api/admin/unlock', {
      method: 'POST', body: JSON.stringify({ pin: flow.newPin })
    });
    setAdminSession(session);
    if (flow.mode === 'change') {
      flow.onAuthorized = async () => {
        await loadScreenTimeSettings();
        await loadFaceRecognitionSettings();
        const status = document.getElementById('screen-time-settings-status');
        if (status) {
          status.textContent = 'Parent PIN saved.';
          status.classList.add('is-success');
        }
      };
    }
    return finishParentCheckAuthorization();
  } catch (error) {
    errorBox.textContent = error.status === 429 && error.data?.retryAfterSeconds
      ? `${error.message} ${error.data.retryAfterSeconds}s remaining.` : error.message;
    parentCheckPin = '';
    updateParentCheckDisplay();
  } finally {
    if (parentCheckFlow && parentCheckPin.length >= 4) submit.disabled = false;
  }
}

async function finishParentCheckAuthorization({ faceProfileId = null } = {}) {
  const flow = parentCheckFlow;
  if (!flow || flow.settled) return;
  flow.settled = true;
  if (faceProfileId) {
    const profile = screenTimeSettingsSnapshot?.profiles.find(candidate => candidate.id === faceProfileId);
    document.getElementById('parent-check-face-status').textContent = `Welcome, ${profile?.name || 'parent'}`;
    await new Promise(resolve => window.setTimeout(resolve, 700));
  }
  const action = flow.onAuthorized;
  closeModal(document.getElementById('parent-check-modal'));
  if (typeof action === 'function') {
    try {
      await action();
    } catch (error) {
      await showAppNotice('Action could not be completed', error.message);
    }
  }
}

async function openParentPinChange() {
  await requestAdminAuthorization({
    title: 'Change parent PIN',
    prompt: 'Confirm you are a parent to change the PIN.',
    onAuthorized: async () => openParentCheckSheet({
      mode: 'change',
      stage: 'new',
      title: 'Change parent PIN',
      prompt: '',
      onAuthorized: null
    })
  });
}

async function startParentCheckCamera() {
  const facePanel = document.getElementById('parent-check-face');
  const status = document.getElementById('parent-check-face-status');
  try {
    faceDescriptorSnapshot = await faceProfileRequest('api/face-profiles/descriptors');
    const adminIds = new Set(screenTimeSettingsSnapshot?.settings.adminProfileIds || []);
    const enrolledAdminIds = [...adminIds].filter(id => faceDescriptorSnapshot.enabled && faceDescriptorSnapshot.profiles?.[id]?.descriptors?.length);
    if (!enrolledAdminIds.length || !parentCheckFlow || parentCheckFlow.stage !== 'current') return;
    setParentCheckFaceVisible(true);
    status.textContent = 'Looking for a parent…';
    await loadFaceModels();
    if (!parentCheckFlow || parentCheckFlow.stage !== 'current') return;
    buildFaceMatcher(window.faceapi);
    const runId = ++parentCheckRunId;
    const video = document.getElementById('parent-check-video');
    parentCheckStream = await openPreferredFaceCamera(video, faceDescriptorSnapshot.deviceId);
    parentCheckStreak = { profileId: null, descriptors: [] };
    scheduleParentCheckFrame(runId, 400);
  } catch (error) {
    if (parentCheckFlow) {
      setParentCheckFaceVisible(true);
      status.textContent = 'Camera unavailable — use the PIN.';
    }
  }
}

function setParentCheckFaceVisible(visible) {
  const facePanel = document.getElementById('parent-check-face');
  if (!facePanel) return;
  facePanel.hidden = !visible;
  facePanel.closest('.parent-check-content')?.classList.toggle('has-face', visible);
}

function scheduleParentCheckFrame(runId, delay = 450) {
  if (parentCheckTimer) window.clearTimeout(parentCheckTimer);
  parentCheckTimer = window.setTimeout(() => runParentCheckFrame(runId), delay);
}

async function runParentCheckFrame(runId) {
  const flow = parentCheckFlow;
  if (runId !== parentCheckRunId || !parentCheckStream || !flow || flow.settled) return;
  try {
    const video = document.getElementById('parent-check-video');
    if (video.readyState >= 2 && !flow.faceSubmitting) {
      const detections = await window.faceapi.detectAllFaces(
        video,
        new window.faceapi.TinyFaceDetectorOptions({ inputSize: 160, scoreThreshold: FACE_DETECT_MIN_SCORE })
      ).withFaceLandmarks(true).withFaceDescriptors();
      if (runId !== parentCheckRunId || !parentCheckFlow || parentCheckFlow.settled) return;
      const detection = detections.length === 1 && detections[0].detection.score >= FACE_DETECT_MIN_SCORE ? detections[0] : null;
      const winner = detection ? getUnambiguousFaceWinner(detection.descriptor) : null;
      const adminIds = new Set(screenTimeSettingsSnapshot?.settings.adminProfileIds || []);
      if (!winner || !adminIds.has(winner)) {
        parentCheckStreak = { profileId: null, descriptors: [] };
      } else if (parentCheckStreak.profileId === winner) {
        parentCheckStreak.descriptors.push(Array.from(detection.descriptor));
      } else {
        parentCheckStreak = { profileId: winner, descriptors: [Array.from(detection.descriptor)] };
      }
      if (parentCheckStreak.descriptors.length >= 3) {
        flow.faceSubmitting = true;
        document.getElementById('parent-check-face-status').textContent = 'Verifying parent…';
        try {
          const session = await screenTimeRequest('api/admin/face-unlock', {
            method: 'POST', body: JSON.stringify({ descriptors: parentCheckStreak.descriptors.slice(-3) })
          });
          if (runId !== parentCheckRunId || !parentCheckFlow || parentCheckFlow.settled) return;
          setAdminSession(session);
          return finishParentCheckAuthorization({ faceProfileId: session.profileId });
        } catch (error) {
          if (error.status === 429) {
            document.getElementById('parent-check-face-status').textContent = 'Face checks paused — use the PIN.';
            stopParentCheckCamera({ preservePanel: true });
            return;
          }
          parentCheckStreak = { profileId: null, descriptors: [] };
          flow.faceSubmitting = false;
          document.getElementById('parent-check-face-status').textContent = 'Looking for a parent…';
        }
      }
    }
  } catch (error) {
    document.getElementById('parent-check-face-status').textContent = 'Camera unavailable — use the PIN.';
  }
  scheduleParentCheckFrame(runId);
}

function stopParentCheckCamera({ preservePanel = false } = {}) {
  parentCheckRunId += 1;
  if (parentCheckTimer) window.clearTimeout(parentCheckTimer);
  parentCheckTimer = null;
  stopMediaStream(parentCheckStream);
  parentCheckStream = null;
  const video = document.getElementById('parent-check-video');
  if (video?.srcObject) {
    stopMediaStream(video.srcObject);
    video.srcObject = null;
  }
  parentCheckStreak = { profileId: null, descriptors: [] };
  if (!preservePanel) setParentCheckFaceVisible(false);
}

async function doorCheckRequest(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(adminSession?.token ? { 'X-Daylight-Admin': adminSession.token } : {}),
      ...(options.headers || {})
    }
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 403 && data.error === 'Parent session is not valid') clearAdminSession();
    const error = new Error(data.error || 'Door check is unavailable');
    error.status = response.status;
    throw error;
  }
  return data;
}

async function initializeDoorCheckCalendar() {
  const button = document.getElementById('door-check-button');
  if (!button) return;
  if (button.dataset.bound !== 'true') {
    button.dataset.bound = 'true';
    button.addEventListener('click', openDoorCheck);
    document.getElementById('door-try-again')?.addEventListener('click', openDoorCheck);
    document.getElementById('door-check-modal')?.addEventListener('keydown', trapDoorCheckFocus);
  }
  try {
    doorCheckSettingsSnapshot = await doorCheckRequest('api/door-check/settings');
    button.hidden = !doorCheckSettingsSnapshot.enabled;
  } catch (error) {
    button.hidden = true;
    console.warn('[WARN] Door check settings could not be loaded:', error.message);
  }
}

function showDoorStage(stage) {
  for (const name of ['face', 'voice', 'result']) {
    const element = document.getElementById(`door-${name}-stage`);
    if (element) element.hidden = name !== stage;
  }
  const label = document.getElementById('door-check-step-label');
  if (label) label.textContent = stage === 'face' ? 'Look at the camera' : stage === 'voice' ? 'Speak clearly' : 'Result';
}

async function openDoorCheck() {
  const modal = document.getElementById('door-check-modal');
  if (!modal) return;
  stopDoorCheckMedia();
  const runId = ++doorCheckRunId;
  doorCheckFlow = { runId, descriptors: [], faceProfileId: null, faceName: null, settings: null, users: [] };
  showDoorStage('face');
  document.getElementById('door-face-status').textContent = 'Starting camera…';
  document.getElementById('door-result-stage')?.classList.remove('is-failure');
  if (!modal.classList.contains('show') || !modal.contains(document.activeElement)) {
    doorCheckLastFocus = document.activeElement;
  }
  modal.classList.add('show');
  setDoorCheckBackgroundInert(true);
  window.setTimeout(() => modal.querySelector('.door-check-close')?.focus(), 0);
  try {
    const [settings, descriptors, users] = await Promise.all([
      doorCheckRequest('api/door-check/settings'),
      doorCheckRequest('api/face-profiles/descriptors'),
      doorCheckRequest('api/users')
    ]);
    if (runId !== doorCheckRunId || !modal.classList.contains('show')) return;
    if (!settings.enabled) throw new Error('Door check is turned off');
    doorCheckSettingsSnapshot = settings;
    faceDescriptorSnapshot = descriptors;
    doorCheckFlow.settings = settings;
    doorCheckFlow.users = Array.isArray(users) ? users : [];
    const allowed = new Set(settings.allowedProfileIds || []);
    const hasAllowedEnrollment = [...allowed].some(id => descriptors.profiles?.[id]?.descriptors?.length);
    if (!hasAllowedEnrollment) throw new Error('No allowed faces are enrolled');
    const faceapi = await loadFaceModels();
    if (runId !== doorCheckRunId || !modal.classList.contains('show')) return;
    buildFaceMatcher(faceapi);
    const video = document.getElementById('door-check-video');
    doorCheckStream = await openPreferredFaceCamera(video, descriptors.deviceId);
    if (runId !== doorCheckRunId || !modal.classList.contains('show')) {
      stopMediaStream(doorCheckStream);
      doorCheckStream = null;
      return;
    }
    document.getElementById('door-face-status').textContent = 'Hold still for a moment';
    scheduleDoorCheckFrame(runId, 300);
  } catch (error) {
    if (runId !== doorCheckRunId) return;
    showDoorCheckResult({ verified: false, reasons: [error.message] });
  }
}

function scheduleDoorCheckFrame(runId, delay = 450) {
  if (doorCheckTimer) window.clearTimeout(doorCheckTimer);
  doorCheckTimer = window.setTimeout(() => runDoorCheckFrame(runId), delay);
}

async function runDoorCheckFrame(runId) {
  const flow = doorCheckFlow;
  if (runId !== doorCheckRunId || !doorCheckStream || !flow || flow.faceProfileId) return;
  try {
    const video = document.getElementById('door-check-video');
    if (video?.readyState >= 2) {
      const detections = await window.faceapi.detectAllFaces(
        video,
        new window.faceapi.TinyFaceDetectorOptions({ inputSize: 160, scoreThreshold: FACE_DETECT_MIN_SCORE })
      ).withFaceLandmarks(true).withFaceDescriptors();
      if (runId !== doorCheckRunId || !doorCheckFlow) return;
      const detection = detections.length === 1 && detections[0].detection.score >= FACE_DETECT_MIN_SCORE ? detections[0] : null;
      const winner = detection ? getUnambiguousFaceWinner(detection.descriptor) : null;
      const allowed = new Set(flow.settings.allowedProfileIds || []);
      if (!winner || !allowed.has(winner)) {
        flow.descriptors = [];
        flow.faceProfileId = null;
        document.getElementById('door-face-status').textContent = detections.length > 1
          ? 'One person at a time, please' : 'Looking for an allowed person…';
      } else if (!flow.descriptors.length || flow.pendingProfileId === winner) {
        flow.pendingProfileId = winner;
        flow.descriptors.push(Array.from(detection.descriptor));
        document.getElementById('door-face-status').textContent = `Checking… ${flow.descriptors.length} of 3`;
      } else {
        flow.pendingProfileId = winner;
        flow.descriptors = [Array.from(detection.descriptor)];
      }
      if (flow.descriptors.length >= 3) {
        flow.faceProfileId = winner;
        flow.faceName = flow.users.find(user => user.id === winner)?.name || 'there';
        document.getElementById('door-face-status').textContent = `Hi, ${flow.faceName}`;
        window.setTimeout(() => beginDoorVoiceCheck(runId), 650);
        return;
      }
    }
  } catch (error) {
    console.warn('[WARN] Door face frame failed:', error);
    document.getElementById('door-face-status').textContent = 'Camera frame missed — hold still';
  }
  scheduleDoorCheckFrame(runId);
}

function waitDoorCountdown(runId) {
  return new Promise((resolve, reject) => {
    let count = 3;
    const label = document.getElementById('door-countdown');
    const tick = () => {
      if (runId !== doorCheckRunId || !doorCheckFlow) return reject(new Error('Door check closed'));
      if (count === 0) {
        label.textContent = '';
        resolve();
        return;
      }
      label.textContent = String(count);
      count -= 1;
      window.setTimeout(tick, 1000);
    };
    tick();
  });
}

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return window.btoa(binary);
}

function sampleLevel(samples) {
  if (!samples.length) return 0;
  let sum = 0;
  for (const sample of samples) sum += sample * sample;
  return Math.min(100, Math.sqrt(sum / samples.length) * 260);
}

async function recordDoorAudio(levelBarId, durationMs = 4000) {
  if (!window.DaylightAudio) throw new Error('Audio encoder is unavailable');
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('Microphone access is not supported');
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextClass) throw new Error('Audio capture is not supported');
  const releaseVoiceMic = await window.DaylightVoice?.pauseForSharedMic();
  let sharedMicReleased = false;
  const resumeVoiceMic = async () => {
    if (sharedMicReleased) return;
    sharedMicReleased = true;
    await releaseVoiceMic?.();
  };
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true }, video: false
    });
  } catch (error) {
    await resumeVoiceMic();
    throw error;
  }
  let context;
  let source;
  try {
    context = new AudioContextClass();
    source = context.createMediaStreamSource(stream);
  } catch (error) {
    stopMediaStream(stream);
    if (context?.state !== 'closed') await context.close().catch(() => {});
    await resumeVoiceMic();
    throw error;
  }
  const chunks = [];
  const level = document.getElementById(levelBarId);
  let node = null;
  let workletUrl = null;
  let timer = null;
  let settled = false;

  const cleanup = async () => {
    if (timer) window.clearTimeout(timer);
    timer = null;
    try { source.disconnect(); } catch (error) { /* already disconnected */ }
    try { node?.disconnect(); } catch (error) { /* already disconnected */ }
    if (node && 'onaudioprocess' in node) node.onaudioprocess = null;
    if (workletUrl) URL.revokeObjectURL(workletUrl);
    stopMediaStream(stream);
    if (level) {
      level.style.transform = 'scaleX(0)';
      level.parentElement?.setAttribute('aria-valuenow', '0');
    }
    if (context.state !== 'closed') await context.close().catch(() => {});
    await resumeVoiceMic();
  };

  const result = new Promise(async (resolve, reject) => {
    const receive = values => {
      const samples = values instanceof Float32Array ? values : new Float32Array(values);
      chunks.push(new Float32Array(samples));
      if (level) {
        const value = Math.round(sampleLevel(samples));
        level.style.transform = `scaleX(${value / 100})`;
        level.parentElement?.setAttribute('aria-valuenow', String(value));
      }
    };
    try {
      if (context.audioWorklet && typeof window.AudioWorkletNode === 'function') {
        const sourceCode = `class DaylightPcmCapture extends AudioWorkletProcessor { process(inputs) { const samples = inputs[0] && inputs[0][0]; if (samples) this.port.postMessage(samples.slice(0)); return true; } } registerProcessor('daylight-pcm-capture', DaylightPcmCapture);`;
        workletUrl = URL.createObjectURL(new Blob([sourceCode], { type: 'text/javascript' }));
        await context.audioWorklet.addModule(workletUrl);
        node = new AudioWorkletNode(context, 'daylight-pcm-capture');
        node.port.onmessage = event => receive(event.data);
      } else {
        node = context.createScriptProcessor(4096, 1, 1);
        node.onaudioprocess = event => receive(event.inputBuffer.getChannelData(0));
      }
      source.connect(node);
      node.connect(context.destination);
      await context.resume();
      activeDoorAudioCapture = {
        cancel: async () => {
          if (settled) return;
          settled = true;
          await cleanup();
          reject(new Error('Recording stopped'));
        }
      };
      timer = window.setTimeout(async () => {
        if (settled) return;
        settled = true;
        const length = chunks.reduce((total, chunk) => total + chunk.length, 0);
        const merged = new Float32Array(length);
        let offset = 0;
        chunks.forEach(chunk => { merged.set(chunk, offset); offset += chunk.length; });
        const pcm = window.DaylightAudio.downsampleMono(merged, context.sampleRate, 16000);
        const wav = window.DaylightAudio.encodePcm16Wav(pcm, 16000);
        await cleanup();
        resolve(arrayBufferToBase64(wav));
      }, durationMs);
    } catch (error) {
      settled = true;
      await cleanup();
      reject(error);
    }
  });

  try {
    return await result;
  } finally {
    activeDoorAudioCapture = null;
  }
}

async function beginDoorVoiceCheck(runId) {
  const flow = doorCheckFlow;
  if (runId !== doorCheckRunId || !flow) return;
  try {
    if (flow.settings.mode !== 'passphrase') {
      flow.challenge = await doorCheckRequest('api/door-check/challenge', { method: 'POST', body: '{}' });
    }
    if (runId !== doorCheckRunId || !doorCheckFlow) return;
    showDoorStage('voice');
    let passphraseAudio = null;
    let challengeAudio = null;
    if (flow.settings.mode === 'passphrase' || flow.settings.mode === 'both') {
      document.getElementById('door-voice-heading').textContent = 'Say the family passphrase';
      document.getElementById('door-voice-status').textContent = 'Recording starts after the countdown';
      await waitDoorCountdown(runId);
      document.getElementById('door-voice-status').textContent = 'Listening…';
      passphraseAudio = await recordDoorAudio('door-level-bar');
    }
    if (flow.settings.mode === 'challenge' || flow.settings.mode === 'both') {
      document.getElementById('door-voice-heading').textContent = `Say: ${flow.challenge.phrase}`;
      document.getElementById('door-voice-status').textContent = flow.settings.mode === 'both'
        ? 'Now say the random phrase after the countdown' : 'Recording starts after the countdown';
      await waitDoorCountdown(runId);
      document.getElementById('door-voice-status').textContent = 'Listening…';
      challengeAudio = await recordDoorAudio('door-level-bar');
    }
    if (runId !== doorCheckRunId || !doorCheckFlow) return;
    document.getElementById('door-voice-status').textContent = 'Checking face and voice…';
    const primaryAudio = flow.settings.mode === 'challenge' ? challengeAudio : passphraseAudio;
    const result = await doorCheckRequest('api/door-check/verify', {
      method: 'POST',
      body: JSON.stringify({
        ...(flow.challenge ? { challengeId: flow.challenge.challengeId } : {}),
        descriptors: flow.descriptors.slice(-3),
        audio: primaryAudio,
        ...(flow.settings.mode === 'both' ? { challengeAudio } : {})
      })
    });
    if (runId === doorCheckRunId) showDoorCheckResult(result);
  } catch (error) {
    if (runId === doorCheckRunId && doorCheckFlow) showDoorCheckResult({ verified: false, reasons: [error.message] });
  }
}

function showDoorCheckResult(result) {
  stopDoorCheckCameraStream();
  showDoorStage('result');
  const stage = document.getElementById('door-result-stage');
  const icon = document.getElementById('door-result-icon');
  const heading = document.getElementById('door-result-heading');
  const reason = document.getElementById('door-result-reason');
  const verified = result?.verified === true;
  stage?.classList.toggle('is-failure', !verified);
  if (icon) icon.textContent = verified ? 'check_circle' : 'cancel';
  if (heading) heading.textContent = verified ? `Verified — ${result.name || 'welcome'}` : 'Not verified';
  if (reason) reason.textContent = verified ? 'Face and voice matched.' : (result?.reasons?.[0] || "Didn't catch that — try again");
  window.setTimeout(() => heading?.focus(), 0);
}

function stopDoorCheckCameraStream() {
  if (doorCheckTimer) window.clearTimeout(doorCheckTimer);
  doorCheckTimer = null;
  stopMediaStream(doorCheckStream);
  doorCheckStream = null;
  const video = document.getElementById('door-check-video');
  if (video?.srcObject) {
    stopMediaStream(video.srcObject);
    video.srcObject = null;
  }
}

function trapDoorCheckFocus(event) {
  if (event.key !== 'Tab') return;
  const modal = event.currentTarget;
  const controls = [...modal.querySelectorAll('button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])')]
    .filter(element => !element.hidden && element.offsetParent !== null);
  if (!controls.length) return;
  const first = controls[0];
  const last = controls[controls.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

function setDoorCheckBackgroundInert(inert) {
  const modal = document.getElementById('door-check-modal');
  const siblings = modal?.parentElement ? [...modal.parentElement.children].filter(element => element !== modal) : [];
  [document.getElementById('sidebar'), ...siblings].filter(Boolean)
    .forEach(element => element.toggleAttribute('inert', inert));
}

function stopDoorCheckMedia() {
  doorCheckRunId += 1;
  if (doorCheckTimer) window.clearTimeout(doorCheckTimer);
  doorCheckTimer = null;
  if (activeDoorAudioCapture) void activeDoorAudioCapture.cancel();
  activeDoorAudioCapture = null;
  stopDoorCheckCameraStream();
  doorCheckFlow = null;
}

async function loadGamesPageData({ resumeActive = true } = {}) {
  const status = document.getElementById('games-page-status');
  try {
    const [screenTime, games] = await Promise.all([
      screenTimeRequest('api/screen-time'),
      screenTimeRequest('api/games')
    ]);
    screenTimeSnapshot = screenTime;
    gameLibrary = Array.isArray(games) ? games : [];
    if (selectedGameProfileId && !screenTime.profiles.some(profile => profile.id === selectedGameProfileId)) {
      selectedGameProfileId = null;
    }
    renderGamesPage();
    void syncFaceRecognitionState();
    if (resumeActive && screenTime.activeSession && !activeGameSession) {
      const game = gameLibrary.find(candidate => candidate.id === screenTime.activeSession.gameId);
      const profile = screenTime.profiles.find(candidate => candidate.id === screenTime.activeSession.profileId);
      if (game && profile) {
        selectedGameProfileId = profile.id;
        openRunningGame(screenTime.activeSession, game, profile);
      }
    }
  } catch (error) {
    console.error('[ERROR] Failed to load games:', error);
    if (status) status.textContent = error.message;
    const grid = document.getElementById('games-grid');
    if (grid) grid.innerHTML = `<div class="games-error"><i class="material-icons" aria-hidden="true">error_outline</i><span>${escapeHtml(error.message)}</span><button type="button" class="btn btn-secondary" id="retry-games">Try again</button></div>`;
    document.getElementById('retry-games')?.addEventListener('click', () => loadGamesPageData());
  }
}

function formatRemainingMinutes(profile) {
  if (!screenTimeSnapshot?.settings.enabled) return 'No limit';
  if (profile.remainingMinutes <= 0) return 'No time left';
  if (profile.remainingMinutes < 1) return 'Less than 1 min left';
  return `${Math.ceil(profile.remainingMinutes)} min left`;
}

function renderGamesPage() {
  const profiles = screenTimeSnapshot?.profiles || [];
  const selected = profiles.find(profile => profile.id === selectedGameProfileId) || null;
  const profileList = document.getElementById('profile-list');
  const status = document.getElementById('games-page-status');
  const mode = document.getElementById('screen-time-mode');
  const gate = document.getElementById('game-gate-panel');
  const blockingList = document.getElementById('game-blocking-list');
  const hint = document.getElementById('game-selection-hint');
  const grid = document.getElementById('games-grid');
  if (!profileList || !grid) return;

  mode.textContent = screenTimeSnapshot.settings.enabled ? 'Daily limits on' : 'Limits paused';
  if (!profiles.length) {
    profileList.innerHTML = `<div class="profile-list-empty"><i class="material-icons" aria-hidden="true">person_off</i><div><strong>No people yet</strong><span>Add a household member in Settings first.</span></div><button type="button" class="btn btn-secondary" id="open-user-settings">Open Settings</button></div>`;
    document.getElementById('open-user-settings')?.addEventListener('click', openUserManagementSettings);
  } else {
    profileList.innerHTML = profiles.map(profile => `
      <button type="button" class="profile-item${profile.id === selectedGameProfileId ? ' selected' : ''}" data-game-profile="${escapeHtml(profile.id)}" aria-pressed="${profile.id === selectedGameProfileId}" style="--profile-color:${escapeHtml(getValidCalendarColor(profile.color))}">
        <span class="profile-avatar">${escapeHtml(getProfileInitials(profile.name))}</span>
        <span class="profile-info"><span class="profile-name">${escapeHtml(profile.name || 'Unnamed')}</span><span class="profile-playtime">${escapeHtml(formatRemainingMinutes(profile))}</span></span>
      </button>`).join('');
  }

  const isBlocked = Boolean(selected?.blocking?.length && !pendingGameOverridePin);
  gate.hidden = !isBlocked;
  if (isBlocked) {
    blockingList.innerHTML = selected.blocking.map(item => item.type === 'chore'
      ? `<li><button type="button" class="game-blocking-chore" data-complete-blocking-chore="${escapeHtml(item.id)}"><i class="material-icons" aria-hidden="true">check_box_outline_blank</i><span>${escapeHtml(item.title)}</span></button></li>`
      : `<li><i class="material-icons" aria-hidden="true">routine</i><span>${escapeHtml(item.title)}</span></li>`).join('');
  }
  hint.hidden = Boolean(selected) || isBlocked;
  if (status) {
    status.textContent = !selected ? 'Choose who is playing to begin.'
      : isBlocked ? `${selected.name} has ${selected.blocking.length} item${selected.blocking.length === 1 ? '' : 's'} to finish.`
        : pendingGameOverridePin ? `Parent override ready for ${selected.name}. Choose one game.`
          : `${selected.name} has ${formatRemainingMinutes(selected).toLowerCase()}.`;
  }

  if (!gameLibrary.length) {
    grid.innerHTML = '<div class="games-empty"><i class="material-icons" aria-hidden="true">sports_esports</i><span>No games have been added yet.</span></div>';
    return;
  }
  const disabled = !selected || isBlocked || Boolean(screenTimeSnapshot.activeSession) ||
    (screenTimeSnapshot.settings.enabled && selected.remainingMinutes <= 0);
  grid.innerHTML = gameLibrary.map(game => `
    <article class="game-item${disabled ? ' is-disabled' : ''}">
      <button type="button" class="game-remove" data-remove-game="${escapeHtml(game.id)}" aria-label="Remove ${escapeHtml(game.title)}"><i class="material-icons" aria-hidden="true">delete</i></button>
      <button type="button" class="game-launch" data-launch-game="${escapeHtml(game.id)}" ${disabled ? 'disabled' : ''}>
        <span class="game-icon"><i class="material-icons" aria-hidden="true">${escapeHtml(game.icon || 'sports_esports')}</i></span>
        <span class="game-title">${escapeHtml(game.title)}</span>
        <span class="game-availability">${!selected ? 'Choose a player' : isBlocked ? 'Chores first' : screenTimeSnapshot.activeSession ? 'Screen in use' : (screenTimeSnapshot.settings.enabled && selected.remainingMinutes <= 0) ? 'No time left' : 'Play'}</span>
      </button>
    </article>`).join('');
}

function selectGameProfile(profileId, source = 'manual') {
  if (!screenTimeSnapshot?.profiles?.some(profile => profile.id === profileId)) return false;
  selectedGameProfileId = profileId;
  pendingGameOverridePin = null;
  console.log(`[INFO] Game profile selected by ${source}:`, profileId);
  renderGamesPage();
  return true;
}
window.selectGameProfile = selectGameProfile;

async function completeBlockingChoreFromGames(event) {
  const button = event.target.closest('[data-complete-blocking-chore]');
  if (!button || button.disabled) return;
  const status = document.getElementById('games-page-status');
  button.disabled = true;
  if (status) status.textContent = 'Completing chore…';
  try {
    const response = await fetch(`api/chores/${encodeURIComponent(button.dataset.completeBlockingChore)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'completed' })
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'Unable to complete this chore');
    const refresh = await fetch('api/chores');
    if (!refresh.ok) throw new Error('The chore was completed, but stars could not be refreshed yet');
    await loadGamesPageData({ resumeActive: false });
  } catch (error) {
    if (status) status.textContent = error.message;
    button.disabled = false;
  }
}

async function faceProfileRequest(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(adminSession?.token ? { 'X-Daylight-Admin': adminSession.token } : {}),
      ...(options.headers || {})
    }
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 403 && data.error === 'Parent session is not valid') clearAdminSession();
    const error = new Error(data.error || 'Face recognition could not be updated');
    error.status = response.status;
    error.data = data;
    throw error;
  }
  return data;
}

function loadFaceApi() {
  if (window.faceapi) return Promise.resolve(window.faceapi);
  if (faceApiScriptPromise) return faceApiScriptPromise;
  faceApiScriptPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'vendor/face-api/face-api.js';
    script.async = true;
    script.onload = () => window.faceapi ? resolve(window.faceapi) : reject(new Error('Face recognition library did not initialize'));
    script.onerror = () => reject(new Error('Face recognition library could not be loaded'));
    document.head.appendChild(script);
  }).catch(error => {
    faceApiScriptPromise = null;
    throw error;
  });
  return faceApiScriptPromise;
}

// TensorFlow.js ranks its WebAssembly backend first whenever WebGL is unavailable,
// but that backend fetches its .wasm binaries from a CDN — unreachable offline and
// through HA ingress — and then every call fails with "backend 'wasm' has not yet
// been initialized". Pin WebGL (the panel's Intel GPU) and fall back to the
// pure-JS CPU backend, which is slower but needs nothing downloaded.
// Detector confidence answers "is this a face?", not "whose face is it?". The tiny
// detector scores a plainly visible face around 0.6-0.85, so a 0.8 floor discarded
// nearly every frame before matching (measured: an enrolled face at 0.685 was never
// compared). Protection against picking the wrong child comes from the descriptor
// distance threshold, the runner-up margin, three consecutive frames and "Not me".
// Enrolment asks a little more, because a poor sample degrades every later match.
const FACE_DETECT_MIN_SCORE = 0.5;
const FACE_ENROL_MIN_SCORE = 0.6;

async function ensureFaceBackend(faceapi) {
  const tf = faceapi.tf;
  for (const backend of ['webgl', 'cpu']) {
    try {
      if (await tf.setBackend(backend)) {
        await tf.ready();
        return backend;
      }
    } catch (error) {
      console.warn(`[WARN] TensorFlow.js backend '${backend}' unavailable:`, error);
    }
  }
  throw new Error('No usable TensorFlow.js backend');
}

async function loadFaceModels() {
  if (faceModelsPromise) return faceModelsPromise;
  faceModelsPromise = loadFaceApi().then(async faceapi => {
    await ensureFaceBackend(faceapi);
    await Promise.all([
      faceapi.nets.tinyFaceDetector.loadFromUri('models'),
      faceapi.nets.faceLandmark68TinyNet.loadFromUri('models'),
      faceapi.nets.faceRecognitionNet.loadFromUri('models')
    ]);
    return faceapi;
  }).catch(error => {
    faceModelsPromise = null;
    throw error;
  });
  return faceModelsPromise;
}

function stopMediaStream(stream) {
  if (!stream) return;
  stream.getTracks().forEach(track => track.stop());
}

async function openPreferredFaceCamera(video, savedDeviceId) {
  if (!navigator.mediaDevices?.getUserMedia || !navigator.mediaDevices?.enumerateDevices) {
    throw new Error('Camera access is not supported');
  }
  let stream = null;
  if (savedDeviceId) {
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: { deviceId: { exact: savedDeviceId }, width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false
      });
    } catch (error) {
      console.info('[INFO] Saved face camera is unavailable; choosing another camera');
    }
  }
  if (!stream) {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 640 }, height: { ideal: 480 } },
      audio: false
    });
    const devices = await navigator.mediaDevices.enumerateDevices();
    const preferred = devices.find(device => device.kind === 'videoinput' && device.label.includes('S2340T'));
    const activeDeviceId = stream.getVideoTracks()[0]?.getSettings?.().deviceId;
    if (preferred?.deviceId && preferred.deviceId !== activeDeviceId) {
      stopMediaStream(stream);
      stream = await navigator.mediaDevices.getUserMedia({
        video: { deviceId: { exact: preferred.deviceId }, width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false
      });
    }
  }
  video.srcObject = stream;
  try {
    await video.play();
  } catch (error) {
    stopMediaStream(stream);
    video.srcObject = null;
    throw error;
  }
  return stream;
}

function isGamesPageVisible() {
  return Boolean(document.getElementById('games-content')?.classList.contains('active-content'));
}

function isGameSessionActive() {
  return Boolean(activeGameSession || screenTimeSnapshot?.activeSession);
}

function setFaceCameraStatus(message, state = '') {
  const indicator = document.getElementById('face-camera-status');
  const text = document.getElementById('face-camera-status-text');
  if (!indicator || !text) return;
  indicator.hidden = !message;
  indicator.classList.toggle('is-active', state === 'active');
  indicator.classList.toggle('is-unavailable', state === 'unavailable');
  text.textContent = message;
}

async function loadFaceRecognitionForGames() {
  try {
    faceDescriptorSnapshot = await faceProfileRequest('api/face-profiles/descriptors');
    await syncFaceRecognitionState();
  } catch (error) {
    stopFaceRecognitionCamera();
    setFaceCameraStatus('Camera unavailable — tap your name instead', 'unavailable');
  }
}

function buildFaceMatcher(faceapi) {
  const entries = Object.entries(faceDescriptorSnapshot?.profiles || {})
    .filter(([, profile]) => Array.isArray(profile.descriptors) && profile.descriptors.length)
    .map(([profileId, profile]) => new faceapi.LabeledFaceDescriptors(
      profileId,
      profile.descriptors.map(descriptor => new Float32Array(descriptor))
    ));
  faceRecognitionMatcher = entries.length
    ? new faceapi.FaceMatcher(entries, faceDescriptorSnapshot.threshold || 0.5)
    : null;
  return entries.length;
}

async function syncFaceRecognitionState() {
  if (!faceDescriptorSnapshot?.enabled) {
    stopFaceRecognitionCamera({ clearBanner: true });
    setFaceCameraStatus('');
    return;
  }
  if (!isGamesPageVisible() || document.hidden || isGameSessionActive() || document.querySelector('.modal.show')) {
    stopFaceRecognitionCamera({ clearBanner: true });
    if (isGamesPageVisible() && (isGameSessionActive() || document.querySelector('.modal.show'))) {
      setFaceCameraStatus('Camera paused');
    }
    return;
  }
  if (faceRecognitionStream) return;
  const enrolledCount = Object.keys(faceDescriptorSnapshot.profiles || {}).length;
  if (!enrolledCount) {
    setFaceCameraStatus('No faces enrolled — tap your name instead');
    return;
  }
  const runId = ++faceRecognitionRunId;
  try {
    setFaceCameraStatus('Starting camera…');
    const faceapi = await loadFaceModels();
    if (runId !== faceRecognitionRunId || !isGamesPageVisible() || document.hidden) return;
    if (!buildFaceMatcher(faceapi)) return;
    const video = document.getElementById('face-recognition-video');
    const stream = await openPreferredFaceCamera(video, faceDescriptorSnapshot.deviceId);
    if (runId !== faceRecognitionRunId || !isGamesPageVisible() || document.hidden || isGameSessionActive() || document.querySelector('.modal.show')) {
      stopMediaStream(stream);
      if (video) video.srcObject = null;
      return;
    }
    faceRecognitionStream = stream;
    setFaceCameraStatus('Camera on', 'active');
    scheduleFaceRecognitionFrame(runId, 0);
  } catch (error) {
    if (runId !== faceRecognitionRunId) return;
    console.warn('[WARN] Face recognition camera unavailable:', error);
    stopFaceRecognitionCamera();
    setFaceCameraStatus('Camera unavailable — tap your name instead', 'unavailable');
  }
}

function scheduleFaceRecognitionFrame(runId, delay = 500) {
  if (faceRecognitionTimer) window.clearTimeout(faceRecognitionTimer);
  faceRecognitionTimer = window.setTimeout(() => runFaceRecognitionFrame(runId), delay);
}

async function runFaceRecognitionFrame(runId) {
  if (runId !== faceRecognitionRunId || !faceRecognitionStream) return;
  if (!isGamesPageVisible() || document.hidden || isGameSessionActive() || document.querySelector('.modal.show')) {
    stopFaceRecognitionCamera({ clearBanner: !isGamesPageVisible() });
    return;
  }
  if (pendingFaceSelection) {
    scheduleFaceRecognitionFrame(runId);
    return;
  }
  try {
    const video = document.getElementById('face-recognition-video');
    if (!video || video.readyState < 2) {
      scheduleFaceRecognitionFrame(runId);
      return;
    }
    const faceapi = window.faceapi;
    const detections = await faceapi.detectAllFaces(
      video,
      new faceapi.TinyFaceDetectorOptions({ inputSize: 160, scoreThreshold: 0.5 })
    ).withFaceLandmarks(true).withFaceDescriptors();
    if (runId !== faceRecognitionRunId || !faceRecognitionStream) return;
    if (document.hidden || isGameSessionActive() || document.querySelector('.modal.show')) {
      stopFaceRecognitionCamera({ clearBanner: true });
      return;
    }
    const detection = detections.length === 1 && detections[0].detection.score >= FACE_DETECT_MIN_SCORE ? detections[0] : null;
    const winner = detection ? getUnambiguousFaceWinner(detection.descriptor) : null;
    if (!winner || winner === selectedGameProfileId || (suppressedFaceProfiles.get(winner) || 0) > Date.now()) {
      faceRecognitionStreak = { profileId: null, count: 0 };
    } else if (faceRecognitionStreak.profileId === winner) {
      faceRecognitionStreak.count += 1;
    } else {
      faceRecognitionStreak = { profileId: winner, count: 1 };
    }
    if (faceRecognitionStreak.count >= 3 && winner !== selectedGameProfileId) {
      showPendingFaceSelection(winner);
      faceRecognitionStreak = { profileId: null, count: 0 };
    }
  } catch (error) {
    console.warn('[WARN] Face recognition frame failed:', error);
  }
  scheduleFaceRecognitionFrame(runId);
}

function getUnambiguousFaceWinner(descriptor) {
  if (!faceRecognitionMatcher || !window.faceapi) return null;
  const bestMatch = faceRecognitionMatcher.findBestMatch(descriptor);
  if (bestMatch.label === 'unknown') return null;
  const distances = Object.entries(faceDescriptorSnapshot.profiles || {}).map(([profileId, profile]) => ({
    profileId,
    distance: Math.min(...profile.descriptors.map(sample =>
      window.faceapi.euclideanDistance(descriptor, new Float32Array(sample))))
  })).sort((a, b) => a.distance - b.distance);
  const best = distances[0];
  const second = distances[1];
  const threshold = faceDescriptorSnapshot.threshold || 0.5;
  if (!best || best.profileId !== bestMatch.label || best.distance > threshold) return null;
  if (second && second.distance - best.distance < 0.08) return null;
  return best.profileId;
}

function showPendingFaceSelection(profileId) {
  const profile = screenTimeSnapshot?.profiles.find(candidate => candidate.id === profileId);
  const banner = document.getElementById('face-match-banner');
  const message = document.getElementById('face-match-message');
  if (!profile || !banner || !message || pendingFaceSelection) return;
  let seconds = 3;
  const update = () => { message.textContent = `Hi ${profile.name || 'there'}! Choosing you in ${seconds}…`; };
  update();
  banner.hidden = false;
  const interval = window.setInterval(() => {
    seconds -= 1;
    if (seconds > 0) update();
  }, 1000);
  const timeout = window.setTimeout(() => {
    clearPendingFaceSelection();
    window.selectGameProfile(profileId, 'camera');
  }, 3000);
  pendingFaceSelection = { profileId, interval, timeout };
}

function clearPendingFaceSelection() {
  if (pendingFaceSelection) {
    window.clearInterval(pendingFaceSelection.interval);
    window.clearTimeout(pendingFaceSelection.timeout);
  }
  pendingFaceSelection = null;
  const banner = document.getElementById('face-match-banner');
  if (banner) banner.hidden = true;
}

function rejectPendingFaceSelection() {
  if (!pendingFaceSelection) return;
  suppressedFaceProfiles.set(pendingFaceSelection.profileId, Date.now() + 30000);
  clearPendingFaceSelection();
  faceRecognitionStreak = { profileId: null, count: 0 };
}

function stopFaceRecognitionCamera({ clearBanner = false } = {}) {
  faceRecognitionRunId += 1;
  if (faceRecognitionTimer) window.clearTimeout(faceRecognitionTimer);
  faceRecognitionTimer = null;
  stopMediaStream(faceRecognitionStream);
  faceRecognitionStream = null;
  const video = document.getElementById('face-recognition-video');
  if (video?.srcObject) {
    stopMediaStream(video.srcObject);
    video.srcObject = null;
  }
  faceRecognitionStreak = { profileId: null, count: 0 };
  if (clearBanner) clearPendingFaceSelection();
}

async function handleAddGame(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const errorBox = document.getElementById('add-game-error');
  const submit = form.querySelector('[type="submit"]');
  submit.disabled = true;
  errorBox.textContent = '';
  try {
    await screenTimeRequest('api/games', {
      method: 'POST',
      body: JSON.stringify({
        title: document.getElementById('gameTitle').value,
        url: document.getElementById('gameURL').value,
        icon: document.getElementById('gameIcon').value
      })
    });
    form.reset();
    document.getElementById('gameIcon').value = 'sports_esports';
    closeModal(document.getElementById('add-game-modal'));
    await loadGamesPageData({ resumeActive: false });
  } catch (error) {
    errorBox.textContent = error.message;
  } finally {
    submit.disabled = false;
  }
}

async function startGameSession(gameId) {
  const game = gameLibrary.find(candidate => candidate.id === gameId);
  const profile = screenTimeSnapshot?.profiles.find(candidate => candidate.id === selectedGameProfileId);
  if (!game || !profile) return;
  const status = document.getElementById('games-page-status');
  const usedParentOverride = Boolean(pendingGameOverridePin);
  try {
    const session = await screenTimeRequest('api/screen-time/sessions', {
      method: 'POST',
      body: JSON.stringify({ profileId: profile.id, gameId: game.id })
    });
    if (usedParentOverride) touchAdminSession();
    pendingGameOverridePin = null;
    screenTimeSnapshot.activeSession = session;
    openRunningGame(session, game, profile);
    renderGamesPage();
  } catch (error) {
    if (error.data?.blocking) {
      screenTimeSnapshot.profiles.find(candidate => candidate.id === profile.id).blocking = error.data.blocking;
    }
    pendingGameOverridePin = null;
    if (status) status.textContent = error.message;
    renderGamesPage();
    if (error.status === 403 && profile.blocking?.length) openGamePinModal('override', { error: error.message });
  }
}

function openRunningGame(session, game, profile) {
  activeGameSession = session;
  activeGame = game;
  selectedGameProfileId = profile.id;
  gameServerRemainingSeconds = session.remainingSeconds;
  gameServerSyncTime = Date.now();
  shownGameWarnings = new Set();
  const modal = document.getElementById('game-focus-modal');
  const iframe = document.getElementById('game-iframe');
  const timeUp = document.getElementById('game-time-up');
  document.getElementById('game-modal-title').textContent = game.title;
  document.getElementById('game-timer-user').textContent = profile.name;
  timeUp.hidden = true;
  iframe.hidden = false;
  iframe.src = game.url;
  modal.classList.add('show');
  stopFaceRecognitionCamera({ clearBanner: true });
  clearGameTimers();
  renderGameCountdown();
  gameTimerInterval = window.setInterval(renderGameCountdown, 1000);
  gameHeartbeatInterval = window.setInterval(sendGameHeartbeat, 30000);
}

function renderGameCountdown() {
  const display = document.getElementById('game-timer-display');
  if (!display || !activeGameSession) return;
  if (gameServerRemainingSeconds === null) {
    display.textContent = 'No limit';
    return;
  }
  const elapsed = Math.floor((Date.now() - gameServerSyncTime) / 1000);
  const remaining = Math.max(0, gameServerRemainingSeconds - elapsed);
  const minutes = Math.floor(remaining / 60);
  const seconds = remaining % 60;
  display.textContent = `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  showGameWarningIfNeeded(remaining);
  if (remaining <= 0) showGameTimeUp();
}

function showGameWarningIfNeeded(remainingSeconds) {
  const warnings = screenTimeSnapshot?.settings.warnAtMinutes || [];
  const threshold = warnings.find(minutes => remainingSeconds <= minutes * 60 && remainingSeconds > (minutes - 1) * 60);
  if (!threshold || shownGameWarnings.has(threshold)) return;
  shownGameWarnings.add(threshold);
  const banner = document.getElementById('game-warning-banner');
  banner.textContent = `${threshold} minute${threshold === 1 ? '' : 's'} left`;
  banner.hidden = false;
  window.setTimeout(() => { if (banner) banner.hidden = true; }, 5000);
}

async function sendGameHeartbeat() {
  if (!activeGameSession) return;
  try {
    const result = await screenTimeRequest(`api/screen-time/sessions/${encodeURIComponent(activeGameSession.id)}/heartbeat`, { method: 'POST', body: '{}' });
    gameServerRemainingSeconds = result.remainingSeconds;
    gameServerSyncTime = Date.now();
    renderGameCountdown();
  } catch (error) {
    if (error.status === 409) showGameTimeUp();
  }
}

function showGameTimeUp() {
  if (!activeGameSession) return;
  clearGameTimers();
  const profile = screenTimeSnapshot?.profiles.find(candidate => candidate.id === activeGameSession.profileId);
  const iframe = document.getElementById('game-iframe');
  iframe.src = 'about:blank';
  iframe.hidden = true;
  document.getElementById('game-time-up-title').textContent = `Time’s up, ${profile?.name || 'player'}!`;
  document.getElementById('game-time-up').hidden = false;
  document.getElementById('game-timer-display').textContent = '00:00';
}

function clearGameTimers() {
  if (gameTimerInterval) window.clearInterval(gameTimerInterval);
  if (gameHeartbeatInterval) window.clearInterval(gameHeartbeatInterval);
  gameTimerInterval = null;
  gameHeartbeatInterval = null;
}

async function stopActiveGameSession(reason = 'closed') {
  const session = activeGameSession;
  if (!session) return;
  activeGameSession = null;
  clearGameTimers();
  const iframe = document.getElementById('game-iframe');
  if (iframe) iframe.src = 'about:blank';
  try {
    await screenTimeRequest(`api/screen-time/sessions/${encodeURIComponent(session.id)}/stop`, {
      method: 'POST', body: JSON.stringify({ reason })
    });
  } catch (error) {
    console.warn('[WARN] Could not stop game session:', error);
  }
  activeGame = null;
  await loadGamesPageData({ resumeActive: false });
}

function openGamePinModal(action, details = {}) {
  const title = action === 'grant' ? 'Add playtime' : action === 'remove' ? 'Remove game' : 'Parent override';
  const optionsHtml = action === 'grant' ? `<div class="game-grant-options">
    <span>Add:</span>
    ${[5, 10, 15, 30].map(minutes => `<button type="button" data-grant-minutes="${minutes}" class="${minutes === selectedGrantMinutes ? 'selected' : ''}">${minutes} min</button>`).join('')}
  </div>` : '';
  void requestAdminAuthorization({
    title,
    prompt: details.error || (action === 'grant' ? 'Choose minutes, then verify parent access.' : 'Verify parent access to continue.'),
    optionsHtml,
    onAuthorized: async () => {
      if (action === 'override') {
        pendingGameOverridePin = true;
        renderGamesPage();
      } else if (action === 'remove') {
        await screenTimeRequest(`api/games/${encodeURIComponent(details.gameId)}`, {
          method: 'DELETE', body: '{}'
        });
        touchAdminSession();
        await loadGamesPageData({ resumeActive: false });
      } else if (action === 'grant') {
        await screenTimeRequest('api/screen-time/grants', {
          method: 'POST',
          body: JSON.stringify({ profileId: selectedGameProfileId, minutes: selectedGrantMinutes, reason: 'Parent added game time' })
        });
        touchAdminSession();
        const gameId = activeGame?.id;
        await loadGamesPageData({ resumeActive: false });
        const resumed = screenTimeSnapshot.activeSession;
        const profile = screenTimeSnapshot.profiles.find(candidate => candidate.id === selectedGameProfileId);
        if (resumed && gameId && profile) openRunningGame(resumed, activeGame, profile);
        else {
          activeGameSession = null;
          if (gameId) await startGameSession(gameId);
        }
      }
    }
  });
}

async function initializeScreenTimeSettings() {
  const form = document.getElementById('screen-time-settings-form');
  if (!form || form.dataset.bound === 'true') return;
  form.dataset.bound = 'true';
  form.addEventListener('submit', event => {
    event.preventDefault();
    void requestAdminAuthorization({
      title: 'Save screen time',
      prompt: 'Verify parent access to save these settings.',
      onAuthorized: saveScreenTimeSettings
    });
  });
  document.getElementById('screen-time-set-pin')?.addEventListener('click', openParentPinChange);
  await loadScreenTimeSettings();
}

async function loadScreenTimeSettings() {
  const status = document.getElementById('screen-time-settings-status');
  try {
    screenTimeSettingsSnapshot = await screenTimeRequest('api/screen-time');
    const settings = screenTimeSettingsSnapshot.settings;
    document.getElementById('screen-time-enabled').checked = settings.enabled;
    document.getElementById('screen-time-require-chores').checked = settings.requireChoresFirst;
    document.getElementById('screen-time-include-routines').checked = settings.includeRoutines;
    document.getElementById('screen-time-default-minutes').value = settings.defaultDailyMinutes;
    document.getElementById('screen-time-pin-state').textContent = settings.pinSet ? 'PIN protected' : 'PIN not set';
    document.getElementById('screen-time-set-pin').innerHTML = `<i class="material-icons" aria-hidden="true">pin</i> ${settings.pinSet ? 'Change PIN' : 'Set PIN'}`;
    const parentProfiles = document.getElementById('screen-time-admin-profiles');
    if (parentProfiles) {
      const adminIds = new Set(settings.adminProfileIds || []);
      parentProfiles.innerHTML = screenTimeSettingsSnapshot.profiles.length
        ? screenTimeSettingsSnapshot.profiles.map(profile => `
          <label class="parent-profile-chip" style="--profile-color:${escapeHtml(getValidCalendarColor(profile.color))}">
            <input type="checkbox" value="${escapeHtml(profile.id)}" data-admin-profile${adminIds.has(profile.id) ? ' checked' : ''}>
            <span class="profile-avatar">${escapeHtml(getProfileInitials(profile.name))}</span>
            <span>${escapeHtml(profile.name || 'Unnamed')}</span>
          </label>`).join('')
        : '<p class="setting-description">Add household profiles before choosing parents.</p>';
    }
    const profiles = document.getElementById('screen-time-profile-settings');
    profiles.innerHTML = screenTimeSettingsSnapshot.profiles.length
      ? screenTimeSettingsSnapshot.profiles.map(profile => `
        <label class="screen-time-profile-setting" style="--profile-color:${escapeHtml(getValidCalendarColor(profile.color))}">
          <span class="profile-avatar">${escapeHtml(getProfileInitials(profile.name))}</span>
          <span class="screen-time-profile-name">${escapeHtml(profile.name || 'Unnamed')}</span>
          <input type="number" min="0" max="1440" step="1" value="${escapeHtml(String(profile.dailyMinutes))}" data-screen-time-profile="${escapeHtml(profile.id)}" aria-label="Daily minutes for ${escapeHtml(profile.name || 'profile')}">
          <span>min/day</span>
        </label>`).join('')
      : '<p class="setting-description">Add household profiles before setting individual limits.</p>';
    status.textContent = settings.pinSet ? '' : 'Your first parent action will ask you to create a PIN.';
    status.classList.remove('is-error', 'is-success');
  } catch (error) {
    status.textContent = error.message;
    status.classList.add('is-error');
  }
}

function collectScreenTimeSettings() {
  const profiles = {};
  document.querySelectorAll('[data-screen-time-profile]').forEach(input => {
    profiles[input.dataset.screenTimeProfile] = { dailyMinutes: Number(input.value) };
  });
  return {
    enabled: document.getElementById('screen-time-enabled').checked,
    requireChoresFirst: document.getElementById('screen-time-require-chores').checked,
    includeRoutines: document.getElementById('screen-time-include-routines').checked,
    defaultDailyMinutes: Number(document.getElementById('screen-time-default-minutes').value),
    profiles,
    adminProfileIds: [...document.querySelectorAll('[data-admin-profile]:checked')].map(input => input.value)
  };
}

async function saveScreenTimeSettings() {
  const status = document.getElementById('screen-time-settings-status');
  const submit = document.querySelector('#screen-time-settings-form [type="submit"]');
  submit.disabled = true;
  status.textContent = 'Saving…';
  status.classList.remove('is-error', 'is-success');
  try {
    await screenTimeRequest('api/screen-time/settings', {
      method: 'PUT', body: JSON.stringify(collectScreenTimeSettings())
    });
    touchAdminSession();
    await loadScreenTimeSettings();
    status.textContent = 'Screen time settings saved.';
    status.classList.add('is-success');
  } catch (error) {
    status.textContent = error.message;
    status.classList.add('is-error');
  } finally {
    submit.disabled = false;
  }
}

async function initializeFaceRecognitionSettings() {
  const form = document.getElementById('face-recognition-settings-form');
  if (!form || form.dataset.bound === 'true') return;
  form.dataset.bound = 'true';
  form.addEventListener('submit', event => {
    event.preventDefault();
    requestFacePinAction('faceSettings');
  });
  document.getElementById('face-match-threshold')?.addEventListener('input', event => {
    document.getElementById('face-match-threshold-value').textContent = Number(event.target.value).toFixed(2);
  });
  document.getElementById('refresh-face-cameras')?.addEventListener('click', async event => {
    const button = event.currentTarget;
    button.disabled = true;
    try {
      await populateFaceCameraOptions({ requestPermission: true });
      setFaceSettingsStatus('Camera list refreshed.');
    } catch (error) {
      setFaceSettingsStatus('Cameras could not be listed. You can keep automatic selection.', true);
    } finally {
      button.disabled = false;
    }
  });
  document.getElementById('face-profile-settings')?.addEventListener('click', event => {
    const enroll = event.target.closest('[data-enroll-face]');
    if (enroll) return requestFacePinAction('faceEnroll', { profileId: enroll.dataset.enrollFace });
    const remove = event.target.closest('[data-delete-face]');
    if (remove) requestFacePinAction('faceDelete', { profileId: remove.dataset.deleteFace });
  });
  document.getElementById('delete-all-face-data')?.addEventListener('click', () => requestFacePinAction('faceDeleteAll'));
  document.getElementById('cancel-face-enrollment')?.addEventListener('click', () => closeModal(document.getElementById('face-enrollment-modal')));
  await loadFaceRecognitionSettings();
  await populateFaceCameraOptions();
}

function setFaceSettingsStatus(message, isError = false, isSuccess = false) {
  const status = document.getElementById('face-settings-status');
  if (!status) return;
  status.textContent = message;
  status.classList.toggle('is-error', isError);
  status.classList.toggle('is-success', isSuccess);
}

async function loadFaceRecognitionSettings() {
  try {
    faceProfilesSnapshot = await faceProfileRequest('api/face-profiles');
    faceDescriptorSnapshot = null;
    const enabled = document.getElementById('face-recognition-enabled');
    const threshold = document.getElementById('face-match-threshold');
    if (enabled) enabled.checked = faceProfilesSnapshot.enabled;
    if (threshold) threshold.value = faceProfilesSnapshot.threshold;
    const thresholdValue = document.getElementById('face-match-threshold-value');
    if (thresholdValue) thresholdValue.textContent = Number(faceProfilesSnapshot.threshold).toFixed(2);
    const state = document.getElementById('face-recognition-state');
    if (state) state.textContent = faceProfilesSnapshot.enabled ? 'Enabled' : 'Off by default';
    renderFaceProfileSettings();
    const anyEnrolled = faceProfilesSnapshot.profiles.some(profile => profile.enrolled);
    const deleteAll = document.getElementById('delete-all-face-data');
    if (deleteAll) deleteAll.disabled = !anyEnrolled;
    setFaceSettingsStatus(screenTimeSettingsSnapshot?.settings.pinSet
      ? '' : 'Your first parent action will ask you to create a PIN.');
  } catch (error) {
    setFaceSettingsStatus(error.message, true);
  }
}

function renderFaceProfileSettings() {
  const container = document.getElementById('face-profile-settings');
  if (!container) return;
  const profiles = faceProfilesSnapshot?.profiles || [];
  container.innerHTML = profiles.length ? profiles.map(profile => `
    <div class="face-profile-setting" style="--profile-color:${escapeHtml(getValidCalendarColor(profile.color))}">
      <span class="profile-avatar">${escapeHtml(getProfileInitials(profile.name))}</span>
      <span class="face-profile-copy">
        <strong>${escapeHtml(profile.name || 'Unnamed')}</strong>
        <small>${profile.enrolled ? `${profile.sampleCount} sample${profile.sampleCount === 1 ? '' : 's'} stored` : 'Not enrolled'}</small>
      </span>
      <button type="button" class="btn btn-secondary" data-enroll-face="${escapeHtml(profile.profileId)}">${profile.enrolled ? 'Re-enroll' : 'Enroll'}</button>
      ${profile.enrolled ? `<button type="button" class="btn btn-danger delete-face-profile" data-delete-face="${escapeHtml(profile.profileId)}">Delete face data</button>` : ''}
    </div>`).join('') : '<p class="setting-description">Add household profiles before enrolling faces.</p>';
}

async function initializeDoorCheckSettings() {
  const form = document.getElementById('door-check-settings-form');
  if (!form || form.dataset.bound === 'true') return;
  form.dataset.bound = 'true';
  form.addEventListener('submit', event => {
    event.preventDefault();
    void requestAdminAuthorization({
      title: 'Save door check',
      prompt: 'Verify parent access to change door check settings.',
      onAuthorized: saveDoorCheckSettings
    });
  });
  document.getElementById('door-test-voice')?.addEventListener('click', () => {
    void requestAdminAuthorization({
      title: 'Test door check voice',
      prompt: 'Verify parent access before testing the family passphrase.',
      onAuthorized: testDoorCheckVoice
    });
  });
  document.getElementById('door-refresh-attempts')?.addEventListener('click', loadDoorCheckAttempts);
  await loadDoorCheckSettings();
  if (hasActiveAdminSession()) await loadDoorCheckAttempts();
}

function setDoorCheckSettingsStatus(message, kind = '') {
  const status = document.getElementById('door-check-settings-status');
  if (!status) return;
  status.textContent = message;
  status.classList.toggle('is-error', kind === 'error');
  status.classList.toggle('is-success', kind === 'success');
}

async function loadDoorCheckSettings() {
  try {
    const [settings, engines, faces] = await Promise.all([
      doorCheckRequest('api/door-check/settings'),
      doorCheckRequest('api/door-check/stt-engines').catch(() => []),
      faceProfilesSnapshot ? Promise.resolve(faceProfilesSnapshot) : faceProfileRequest('api/face-profiles')
    ]);
    doorCheckSettingsSnapshot = settings;
    document.getElementById('door-check-enabled').checked = settings.enabled;
    document.getElementById('door-check-mode').value = settings.mode;
    document.getElementById('door-check-state').textContent = settings.enabled ? 'Enabled' : 'Off by default';
    document.getElementById('door-check-passphrase').value = '';
    document.getElementById('door-check-passphrase-state').textContent = settings.passphraseSet
      ? 'A hashed passphrase is stored. Leave blank to keep it.' : 'No passphrase set.';

    const engineSelect = document.getElementById('door-check-stt-engine');
    engineSelect.innerHTML = '<option value="">Automatic (Faster Whisper if installed)</option>' +
      engines.map(engine => `<option value="${escapeHtml(engine.entityId)}">${escapeHtml(engine.name)}</option>`).join('');
    if (settings.sttEngine && !engines.some(engine => engine.entityId === settings.sttEngine)) {
      engineSelect.insertAdjacentHTML('beforeend', `<option value="${escapeHtml(settings.sttEngine)}">${escapeHtml(settings.sttEngine)} (not found)</option>`);
    }
    engineSelect.value = settings.sttEngine || '';

    const allowed = new Set(settings.allowedProfileIds || []);
    const enrolled = (faces.profiles || []).filter(profile => profile.enrolled);
    const container = document.getElementById('door-check-allowed-profiles');
    container.innerHTML = enrolled.length ? enrolled.map(profile => `
      <label class="door-allowed-profile">
        <input type="checkbox" value="${escapeHtml(profile.profileId)}" data-door-profile${allowed.has(profile.profileId) ? ' checked' : ''}>
        <span>${escapeHtml(profile.name || 'Unnamed')}</span>
      </label>`).join('') : '<p class="setting-description">Enroll at least one face above.</p>';
    setDoorCheckSettingsStatus('');
  } catch (error) {
    setDoorCheckSettingsStatus(error.message, 'error');
  }
}

async function saveDoorCheckSettings() {
  const submit = document.querySelector('#door-check-settings-form [type="submit"]');
  if (submit) submit.disabled = true;
  setDoorCheckSettingsStatus('Saving…');
  try {
    const passphrase = document.getElementById('door-check-passphrase').value;
    const payload = {
      enabled: document.getElementById('door-check-enabled').checked,
      mode: document.getElementById('door-check-mode').value,
      allowedProfileIds: [...document.querySelectorAll('[data-door-profile]:checked')].map(input => input.value),
      sttEngine: document.getElementById('door-check-stt-engine').value || null,
      ...(passphrase.trim() ? { passphrase } : {})
    };
    await doorCheckRequest('api/door-check/settings', { method: 'PUT', body: JSON.stringify(payload) });
    touchAdminSession();
    await loadDoorCheckSettings();
    const calendarButton = document.getElementById('door-check-button');
    if (calendarButton) calendarButton.hidden = !payload.enabled;
    setDoorCheckSettingsStatus('Door check settings saved.', 'success');
  } catch (error) {
    setDoorCheckSettingsStatus(error.message, 'error');
  } finally {
    if (submit) submit.disabled = false;
  }
}

async function loadDoorCheckAttempts() {
  const container = document.getElementById('door-check-attempts');
  if (!container) return;
  try {
    const attempts = await doorCheckRequest('api/door-check/attempts');
    const names = new Map((faceProfilesSnapshot?.profiles || []).map(profile => [profile.profileId, profile.name]));
    container.innerHTML = attempts.length ? attempts.slice(0, 10).map(attempt => {
      const time = new Date(attempt.time);
      const who = attempt.profile ? (names.get(attempt.profile) || attempt.profile) : 'Unknown person';
      const reason = attempt.result === 'verified' ? 'Face + voice' : (attempt.reasons?.[0] || 'Not verified');
      return `<div class="door-attempt is-${attempt.result === 'verified' ? 'verified' : 'failed'}">
        <span><strong>${attempt.result === 'verified' ? 'Verified' : 'Failed'}</strong> · ${escapeHtml(who)}<br><small>${escapeHtml(reason)}</small></span>
        <time datetime="${escapeHtml(attempt.time)}">${escapeHtml(Number.isNaN(time.getTime()) ? '' : time.toLocaleString())}</time>
      </div>`;
    }).join('') : 'No attempts yet.';
  } catch (error) {
    container.textContent = error.message;
  }
}

async function testDoorCheckVoice() {
  const panel = document.getElementById('door-test-panel');
  const prompt = document.getElementById('door-test-prompt');
  const result = document.getElementById('door-test-result');
  const button = document.getElementById('door-test-voice');
  panel.hidden = false;
  result.textContent = '';
  button.disabled = true;
  const runId = ++doorVoiceTestRunId;
  try {
    const settings = await doorCheckRequest('api/door-check/settings');
    let challenge = null;
    if (settings.mode !== 'passphrase') challenge = await doorCheckRequest('api/door-check/challenge', { method: 'POST', body: '{}' });
    const capture = async message => {
      prompt.textContent = message;
      for (let count = 3; count >= 1; count -= 1) {
        if (runId !== doorVoiceTestRunId || !document.getElementById('settings-content')?.classList.contains('active-content')) {
          throw new Error('Voice test stopped');
        }
        result.textContent = String(count);
        await new Promise(resolve => window.setTimeout(resolve, 1000));
      }
      if (runId !== doorVoiceTestRunId) throw new Error('Voice test stopped');
      result.textContent = 'Listening…';
      return recordDoorAudio('door-test-level-bar');
    };
    const audio = await capture(settings.mode === 'challenge'
      ? `Say: ${challenge.phrase}` : 'Say the family passphrase after the countdown.');
    const challengeAudio = settings.mode === 'both'
      ? await capture(`Now say: ${challenge.phrase}`) : null;
    result.textContent = 'Transcribing…';
    const checked = await doorCheckRequest('api/door-check/test-voice', {
      method: 'POST',
      body: JSON.stringify({
        audio,
        ...(challenge ? { challengeId: challenge.challengeId } : {}),
        ...(challengeAudio ? { challengeAudio } : {})
      })
    });
    touchAdminSession();
    result.innerHTML = `<strong>${checked.match ? 'Match' : 'No match'}</strong> · Heard: “${escapeHtml(checked.transcript || 'nothing')}”${checked.challengeTranscript ? ` · Challenge: “${escapeHtml(checked.challengeTranscript)}”` : ''}`;
  } catch (error) {
    result.textContent = error.message;
  } finally {
    button.disabled = false;
  }
}

async function populateFaceCameraOptions({ requestPermission = false } = {}) {
  const select = document.getElementById('face-camera-device');
  if (!select || !navigator.mediaDevices?.enumerateDevices) return;
  let permissionStream = null;
  try {
    if (requestPermission) permissionStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
    const devices = (await navigator.mediaDevices.enumerateDevices()).filter(device => device.kind === 'videoinput');
    const selectedId = faceProfilesSnapshot?.deviceId || select.value || '';
    select.replaceChildren();
    const automatic = document.createElement('option');
    automatic.value = '';
    automatic.textContent = 'Prefer Dell S2340T, then first camera';
    select.appendChild(automatic);
    devices.forEach((device, index) => {
      const option = document.createElement('option');
      option.value = device.deviceId;
      option.textContent = device.label || `Camera ${index + 1}`;
      select.appendChild(option);
    });
    if (selectedId && !devices.some(device => device.deviceId === selectedId)) {
      const unavailable = document.createElement('option');
      unavailable.value = selectedId;
      unavailable.textContent = 'Previously selected camera (unavailable)';
      select.appendChild(unavailable);
    }
    select.value = selectedId;
  } finally {
    stopMediaStream(permissionStream);
  }
}

function collectFaceSettings() {
  return {
    enabled: document.getElementById('face-recognition-enabled').checked,
    deviceId: document.getElementById('face-camera-device').value || null,
    threshold: Number(document.getElementById('face-match-threshold').value)
  };
}

function requestFacePinAction(type, details = {}) {
  const titles = {
    faceSettings: 'Save face settings',
    faceEnroll: 'Enroll face',
    faceDelete: 'Delete face data',
    faceDeleteAll: 'Delete all face data'
  };
  void requestAdminAuthorization({
    title: titles[type] || 'Parent check',
    prompt: type === 'faceEnroll' ? 'Verify parent access before the camera opens.' : 'Verify parent access to continue.',
    onAuthorized: async () => submitFaceProtectedAction(type, details)
  });
}

async function submitFaceProtectedAction(type, details = {}) {
  try {
    if (type === 'faceSettings') {
      await faceProfileRequest('api/face-profiles/settings', {
        method: 'PUT', body: JSON.stringify(collectFaceSettings())
      });
      touchAdminSession();
      await loadFaceRecognitionSettings();
      setFaceSettingsStatus('Face recognition settings saved.', false, true);
    } else if (type === 'faceEnroll') {
      await faceProfileRequest('api/face-profiles/settings', {
        method: 'PUT', body: '{}'
      });
      touchAdminSession();
      await startFaceEnrollment(details.profileId);
    } else if (type === 'faceDelete') {
      await faceProfileRequest(`api/face-profiles/${encodeURIComponent(details.profileId)}`, {
        method: 'DELETE', body: '{}'
      });
      touchAdminSession();
      await loadFaceRecognitionSettings();
      setFaceSettingsStatus('Face data deleted.', false, true);
    } else if (type === 'faceDeleteAll') {
      await faceProfileRequest('api/face-profiles', {
        method: 'DELETE', body: '{}'
      });
      touchAdminSession();
      await loadFaceRecognitionSettings();
      setFaceSettingsStatus('All face data deleted.', false, true);
    }
  } catch (error) {
    setFaceSettingsStatus(error.message, true);
  }
}

async function startFaceEnrollment(profileId) {
  const profile = faceProfilesSnapshot?.profiles.find(candidate => candidate.profileId === profileId);
  if (!profile) return;
  stopFaceEnrollmentCamera();
  const modal = document.getElementById('face-enrollment-modal');
  const video = document.getElementById('face-enrollment-video');
  const guidance = document.getElementById('face-enrollment-guidance');
  const errorBox = document.getElementById('face-enrollment-error');
  document.getElementById('face-enrollment-title').textContent = `Enroll ${profile.name || 'profile'}`;
  document.getElementById('face-enrollment-progress').textContent = '0/5';
  guidance.textContent = 'Preparing the camera…';
  errorBox.textContent = '';
  modal.classList.add('show');
  const runId = ++faceEnrollmentRunId;
  faceEnrollmentState = { profileId, descriptors: [] };
  try {
    await loadFaceModels();
    if (runId !== faceEnrollmentRunId || !modal.classList.contains('show') || document.hidden) return;
    const stream = await openPreferredFaceCamera(video, document.getElementById('face-camera-device')?.value || faceProfilesSnapshot.deviceId);
    if (runId !== faceEnrollmentRunId || !modal.classList.contains('show') || document.hidden) {
      stopMediaStream(stream);
      video.srcObject = null;
      return;
    }
    faceEnrollmentStream = stream;
    guidance.textContent = faceEnrollmentGuidance(0);
    scheduleFaceEnrollmentFrame(runId, 600);
  } catch (error) {
    if (runId !== faceEnrollmentRunId) return;
    stopFaceEnrollmentCamera({ preserveState: true });
    guidance.textContent = 'Camera unavailable.';
    errorBox.textContent = 'Use Find cameras above, check camera permission, then try again.';
  }
}

function faceEnrollmentGuidance(index) {
  return ['Look straight at the camera', 'Turn slightly left', 'Turn slightly right', 'Lift your chin slightly', 'Smile naturally'][index] || 'Saving face data…';
}

function scheduleFaceEnrollmentFrame(runId, delay = 700) {
  if (faceEnrollmentTimer) window.clearTimeout(faceEnrollmentTimer);
  faceEnrollmentTimer = window.setTimeout(() => captureFaceEnrollmentFrame(runId), delay);
}

async function captureFaceEnrollmentFrame(runId) {
  const state = faceEnrollmentState;
  if (runId !== faceEnrollmentRunId || !state || !faceEnrollmentStream || document.hidden) return;
  const video = document.getElementById('face-enrollment-video');
  const guidance = document.getElementById('face-enrollment-guidance');
  const errorBox = document.getElementById('face-enrollment-error');
  try {
    if (video.readyState < 2) return scheduleFaceEnrollmentFrame(runId);
    const detections = await window.faceapi.detectAllFaces(
      video,
      new window.faceapi.TinyFaceDetectorOptions({ inputSize: 160, scoreThreshold: 0.5 })
    ).withFaceLandmarks(true).withFaceDescriptors();
    if (runId !== faceEnrollmentRunId || !faceEnrollmentStream) return;
    if (detections.length === 0) errorBox.textContent = 'No face found — move into the center of the preview.';
    else if (detections.length > 1) errorBox.textContent = 'More than one face found — please enroll one person at a time.';
    else if (detections[0].detection.score < FACE_ENROL_MIN_SCORE) errorBox.textContent = 'Face confidence is too low — face the camera in better light.';
    else {
      errorBox.textContent = '';
      state.descriptors.push(Array.from(detections[0].descriptor));
      document.getElementById('face-enrollment-progress').textContent = `${state.descriptors.length}/5`;
      guidance.textContent = faceEnrollmentGuidance(state.descriptors.length);
      if (state.descriptors.length >= 5) return saveFaceEnrollment(runId);
    }
  } catch (error) {
    errorBox.textContent = 'That frame could not be read. Hold still and try again.';
  }
  scheduleFaceEnrollmentFrame(runId);
}

async function saveFaceEnrollment(runId) {
  const state = faceEnrollmentState;
  if (runId !== faceEnrollmentRunId || !state) return;
  document.getElementById('face-enrollment-guidance').textContent = 'Saving face data…';
  try {
    await faceProfileRequest(`api/face-profiles/${encodeURIComponent(state.profileId)}`, {
      method: 'POST',
      body: JSON.stringify({ descriptors: state.descriptors })
    });
    touchAdminSession();
    closeModal(document.getElementById('face-enrollment-modal'));
    await loadFaceRecognitionSettings();
    setFaceSettingsStatus('Face enrollment saved. Only numeric face vectors were stored.', false, true);
  } catch (error) {
    document.getElementById('face-enrollment-error').textContent = error.message;
    document.getElementById('face-enrollment-guidance').textContent = 'Enrollment was not saved.';
    stopFaceEnrollmentCamera({ preserveState: true });
  }
}

function stopFaceEnrollmentCamera({ preserveState = false } = {}) {
  faceEnrollmentRunId += 1;
  if (faceEnrollmentTimer) window.clearTimeout(faceEnrollmentTimer);
  faceEnrollmentTimer = null;
  stopMediaStream(faceEnrollmentStream);
  faceEnrollmentStream = null;
  const video = document.getElementById('face-enrollment-video');
  if (video?.srcObject) {
    stopMediaStream(video.srcObject);
    video.srcObject = null;
  }
  if (!preserveState) faceEnrollmentState = null;
}

function initializeSettingsPage() {
  console.log('[INFO] Initializing settings page...');

  // Setup display settings event listeners only when settings page is loaded
  setTimeout(async () => {
    console.log('[DEBUG] Settings page timeout reached, setting up elements...');

    const screenBurnProtection = document.getElementById('screen-burn-protection');
    const dimAfterMinutes = document.getElementById('dim-after-minutes');
    const displayClock = document.getElementById('display-clock');

    console.log('[DEBUG] Settings elements found:', {
      screenBurnProtection: !!screenBurnProtection,
      dimAfterMinutes: !!dimAfterMinutes,
      displayClock: !!displayClock
    });

    // Global delegated settings handlers survive Turbo replacing this frame.
    syncDisplaySettingsControls();
    syncThemeControls();

    // Setup camera/microphone test buttons
    const startCameraBtn = document.getElementById('start-camera');
    const stopCameraBtn = document.getElementById('stop-camera');
    const startMicBtn = document.getElementById('start-microphone');
    const stopMicBtn = document.getElementById('stop-microphone');
    const cameraVideo = document.getElementById('camera-test');

    console.log('[DEBUG] Media test elements found:', {
      startCameraBtn: !!startCameraBtn,
      stopCameraBtn: !!stopCameraBtn,
      startMicBtn: !!startMicBtn,
      stopMicBtn: !!stopMicBtn,
      cameraVideo: !!cameraVideo
    });

    if (startCameraBtn && stopCameraBtn && cameraVideo) {
      startCameraBtn.addEventListener('click', async () => {
        try {
          console.log('[INFO] Starting camera test');
          const stream = await navigator.mediaDevices.getUserMedia({ video: true });
          if (document.hidden || !document.getElementById('settings-content')?.classList.contains('active-content')) {
            stopMediaStream(stream);
            return;
          }
          cameraVideo.srcObject = stream;
          startCameraBtn.disabled = true;
          stopCameraBtn.disabled = false;
        } catch (error) {
          console.error('[ERROR] Camera access failed:', error);
          showAppNotice('Camera unavailable', `Camera access failed: ${error.message}`);
        }
      });

      stopCameraBtn.addEventListener('click', () => {
        console.log('[INFO] Stopping camera test');
        stopCameraTest();
      });
      console.log('[DEBUG] Camera button listeners added');
    }

    if (startMicBtn && stopMicBtn) {
      let micStream = null;
      let audioContext = null;
      let analyser = null;
      let micLevelInterval = null;
      let resumeVoiceAfterMicTest = null;

      startMicBtn.addEventListener('click', async () => {
        try {
          console.log('[INFO] Starting microphone test');
          resumeVoiceAfterMicTest = await window.DaylightVoice?.pauseForSharedMic();
          micStream = await navigator.mediaDevices.getUserMedia({ audio: true });

          audioContext = new (window.AudioContext || window.webkitAudioContext)();
          analyser = audioContext.createAnalyser();
          const microphone = audioContext.createMediaStreamSource(micStream);
          microphone.connect(analyser);

          analyser.fftSize = 256;
          const bufferLength = analyser.frequencyBinCount;
          const dataArray = new Uint8Array(bufferLength);

          const micLevelBar = document.getElementById('mic-level-bar');

          micLevelInterval = setInterval(() => {
            analyser.getByteFrequencyData(dataArray);
            const average = dataArray.reduce((a, b) => a + b) / bufferLength;
            const percentage = (average / 255) * 100;
            if (micLevelBar) {
              micLevelBar.style.width = percentage + '%';
            }
          }, 100);

          startMicBtn.disabled = true;
          stopMicBtn.disabled = false;
        } catch (error) {
          console.error('[ERROR] Microphone access failed:', error);
          await resumeVoiceAfterMicTest?.();
          resumeVoiceAfterMicTest = null;
          showAppNotice('Microphone unavailable', `Microphone access failed: ${error.message}`);
        }
      });

      stopMicBtn.addEventListener('click', () => {
        console.log('[INFO] Stopping microphone test');
        if (micStream) {
          micStream.getTracks().forEach(track => track.stop());
          micStream = null;
        }
        if (audioContext) {
          audioContext.close();
          audioContext = null;
        }
        if (micLevelInterval) {
          clearInterval(micLevelInterval);
          micLevelInterval = null;
        }
        void resumeVoiceAfterMicTest?.();
        resumeVoiceAfterMicTest = null;

        const micLevelBar = document.getElementById('mic-level-bar');
        if (micLevelBar) {
          micLevelBar.style.width = '0%';
        }

        startMicBtn.disabled = false;
        stopMicBtn.disabled = true;
      });
      console.log('[DEBUG] Microphone button listeners added');
    }

    // Validates if settings page elements exist before attaching listeners
    const addUserBtn = document.getElementById('add-user-btn');
    if (addUserBtn) {
      const modal = document.getElementById('add-user-modal');
      const form = document.getElementById('add-user-form');

      addUserBtn.addEventListener('click', () => {
        modal.classList.add('show');
        populateUserDropdowns();
        setSuggestedNewProfileColor(settingsProfileCache);
        const input = document.getElementById('new-user-name');
        if (input) input.focus();
      });

      if (form && typeof handleCreateUser === 'function') {
        form.addEventListener('submit', handleCreateUser);
      }

      // Initial fetch
      if (typeof fetchUsers === 'function') {
        fetchUsers();
      }
    }

    // Initialize CalDAV settings (accounts list, connect button, edit form)
    if (typeof initializeCalDAVSettings === 'function') {
      initializeCalDAVSettings();
    }

    if (typeof loadCalendarManagement === 'function') {
      loadCalendarManagement();
    }

    await initializeSchoolMenuSettings();
    await initializeAnnouncementSettings();
    await window.DaylightVoice?.initializeSettings();
    await initializeAssistantMemorySettings();
    await initializeReceiptReaderSettings();
    await initializeScreenTimeSettings();
    await initializeFaceRecognitionSettings();
    await initializeDoorCheckSettings();

    // Re-setup modals for settings page (generic closers)
    setupModals();
    setupColorAndIconSelectors();
    console.log('[DEBUG] Modals re-setup for settings page');

    fetchDisplaySettings();

    console.log('[DEBUG] Settings page initialization complete');
  }, 100);
}

function initializeDebugPage() {
  console.log('[INFO] Debug page loaded in iframe');
  // Debug page is an iframe, so no special initialization needed
}

function stopCameraTest() {
  const video = document.getElementById('camera-test');
  if (video?.srcObject) {
    stopMediaStream(video.srcObject);
    video.srcObject = null;
  }
  const start = document.getElementById('start-camera');
  const stop = document.getElementById('stop-camera');
  if (start) start.disabled = false;
  if (stop) stop.disabled = true;
}

function handleCameraPageChange(target) {
  if (target !== 'calendar-content' && document.getElementById('door-check-modal')?.classList.contains('show')) {
    closeModal(document.getElementById('door-check-modal'));
  }
  if (target !== 'games-content') {
    stopFaceRecognitionCamera({ clearBanner: true });
  }
  if (target !== 'settings-content') {
    doorVoiceTestRunId += 1;
    if (activeDoorAudioCapture) void activeDoorAudioCapture.cancel();
    const enrollmentModal = document.getElementById('face-enrollment-modal');
    if (enrollmentModal?.classList.contains('show')) closeModal(enrollmentModal);
    else stopFaceEnrollmentCamera();
    stopCameraTest();
  }
  if (target === 'games-content') {
    window.setTimeout(() => {
      if (faceDescriptorSnapshot) void syncFaceRecognitionState();
      else void loadFaceRecognitionForGames();
    }, 0);
  }
}

function handleCameraVisibilityChange() {
  if (document.hidden) {
    doorVoiceTestRunId += 1;
    stopDoorCheckMedia();
    stopParentCheckCamera();
    stopFaceRecognitionCamera({ clearBanner: true });
    const enrollmentModal = document.getElementById('face-enrollment-modal');
    if (enrollmentModal?.classList.contains('show')) closeModal(enrollmentModal);
    else stopFaceEnrollmentCamera();
    stopCameraTest();
    return;
  }
  if (isGamesPageVisible()) {
    if (faceDescriptorSnapshot) void syncFaceRecognitionState();
    else void loadFaceRecognitionForGames();
  }
}

// Initialize sidebar and global UI
function initializeSidebar() {
  // Handle sidebar toggle
  const sidebar = document.getElementById('sidebar');
  const sidebarToggle = document.getElementById('sidebar-logo');
  const app = document.getElementById('app');

  // Sidebar collapse is owned solely by js/sidebar-fix.js. This used to bind a

  // second listener to the same element toggling a different class on #app, so

  // after a reload the two states disagreed and expanding never restored.

  void sidebarToggle;

  // Setup tab navigation
  const tabItems = document.querySelectorAll('.tab-item');
  const tabContents = document.querySelectorAll('.tab-content');

  const activateTab = item => {
    const target = item.dataset.tabTarget;
    handleCameraPageChange(target);
    tabItems.forEach(tab => tab.classList.remove('active-tab'));
    tabContents.forEach(content => {
      content.classList.remove('active-content');
      content.style.display = 'none';
    });
    item.classList.add('active-tab');
    const contentFrame = document.getElementById(target);
    if (!contentFrame) return;
    contentFrame.classList.add('active-content');
    contentFrame.style.display = 'block';

    if (target === 'calendar-content') {
      updateClock();
      // Resize as soon as the retained view becomes visible. A tab switch must
      // not wait on calendar discovery or discard a recently loaded snapshot.
      if (calendar && calendar.el === document.getElementById('calendar')) {
        scheduleCalendarSizeUpdate();
        const cached = calendarEventCache.get(getCalendarRangeKey(calendar.view));
        if (!cached || Date.now() - cached.updatedAt >= CALENDAR_REFRESH_MS) calendar.refetchEvents();
      } else if (document.getElementById('calendar')) {
        void refreshCalendarNow();
      }
    }
  };

  tabItems.forEach(item => {
    item.addEventListener('click', async event => {
      event.preventDefault();
      if (item.dataset.tabTarget === 'settings-content') {
        await requestAdminAuthorization({
          title: 'Open Settings',
          prompt: 'Parent access is required for Settings.',
          onAuthorized: async () => {
            activateTab(item);
            if (document.getElementById('screen-time-settings-form')) await loadScreenTimeSettings();
            if (document.getElementById('face-recognition-settings-form')) await loadFaceRecognitionSettings();
            if (document.getElementById('door-check-settings-form')) {
              await loadDoorCheckSettings();
              await loadDoorCheckAttempts();
            }
          }
        });
        return;
      }
      activateTab(item);
    });
  });
}

function initializeGlobalUI() {
  const clockDisplay = document.getElementById('clock-display');

  // Setup event listeners for screen burn protection
  document.addEventListener('mousemove', resetInactivityTimer);
  document.addEventListener('mousedown', resetInactivityTimer);
  document.addEventListener('keypress', resetInactivityTimer);
  document.addEventListener('touchstart', resetInactivityTimer);
  document.addEventListener('scroll', resetInactivityTimer);
  document.removeEventListener('visibilitychange', handleCameraVisibilityChange);
  document.addEventListener('visibilitychange', handleCameraVisibilityChange);

  // Setup modal management
  setupModals();
  setupAppDialog();
  setupParentCheckUi();

  // These listeners live on the stable document, so Turbo frame swaps cannot
  // orphan them or create duplicate handlers when Settings is reopened.
  document.removeEventListener('click', handleDelegatedUiClick);
  document.addEventListener('click', handleDelegatedUiClick);
  document.removeEventListener('change', handleDelegatedSettingsChange);
  document.addEventListener('change', handleDelegatedSettingsChange);

  initializeThemeState();
  fetchDisplaySettings();
  if (!automaticThemeTimer) {
    automaticThemeTimer = setInterval(applyAutomaticTheme, 60 * 1000);
  }

  // Start the clock
  updateClock();
  if (!clockTimer) clockTimer = setInterval(updateClock, 1000);
}

function setupAppDialog() {
  document.getElementById('app-dialog-confirm')?.addEventListener('click', () => settleAppDialog(true));
  document.getElementById('app-dialog-cancel')?.addEventListener('click', () => settleAppDialog(false));
}

function openAppDialog({ title, message, confirmLabel = 'OK', showCancel = false }) {
  const modal = document.getElementById('app-dialog-modal');
  document.getElementById('app-dialog-title').textContent = title;
  document.getElementById('app-dialog-message').textContent = message;
  document.getElementById('app-dialog-confirm').textContent = confirmLabel;
  document.getElementById('app-dialog-cancel').hidden = !showCancel;
  modal.classList.add('show');
  return new Promise(resolve => { appDialogResolver = resolve; });
}

function showAppNotice(title, message) {
  return openAppDialog({ title, message });
}

function requestAppConfirmation(title, message, confirmLabel = 'Continue') {
  return openAppDialog({ title, message, confirmLabel, showCancel: true });
}

function settleAppDialog(value) {
  const resolve = appDialogResolver;
  appDialogResolver = null;
  document.getElementById('app-dialog-modal')?.classList.remove('show');
  if (resolve) resolve(value);
}

function handleDelegatedUiClick(event) {
  const themeButton = event.target.closest('.theme-button[data-theme]');
  if (themeButton) {
    event.preventDefault();
    selectTheme(themeButton.dataset.theme, true);
    return;
  }

  if (activeWeatherPopover && !activeWeatherPopover.contains(event.target)) {
    closeDailyWeatherPopover();
  }
}

function handleDelegatedSettingsChange(event) {
  const { target } = event;
  if (!target?.id) return;

  if (target.id === 'auto-night-mode') {
    displaySettings.autoNightMode = target.checked;
    persistDisplaySettings();
    applyAutomaticTheme();
    return;
  }

  if (target.id === 'night-mode-start' || target.id === 'night-mode-end') {
    const key = target.id === 'night-mode-start' ? 'nightModeStart' : 'nightModeEnd';
    displaySettings[key] = target.value;
    persistDisplaySettings();
    applyAutomaticTheme();
    return;
  }

  if (target.id === 'screen-burn-protection') {
    displaySettings.screenBurnProtection = target.checked;
    if (target.checked) {
      resetInactivityTimer();
    } else {
      if (inactivityTimer) clearTimeout(inactivityTimer);
      wakeScreen();
    }
    persistDisplaySettings();
    return;
  }

  if (target.id === 'dim-after-minutes') {
    displaySettings.dimAfterMinutes = parseInt(target.value, 10);
    resetInactivityTimer();
    persistDisplaySettings();
    return;
  }

  if (target.id === 'display-clock') {
    displaySettings.displayClock = target.checked;
    document.getElementById('clock-display')?.classList.toggle('active', target.checked);
    persistDisplaySettings();
  }
}

async function initializeThemeState() {
  let storedTheme;
  try {
    storedTheme = localStorage.getItem('daylight-theme');
  } catch (error) {
    console.warn('[WARN] Could not read local theme:', error);
  }

  selectedTheme = supportedThemes.includes(storedTheme)
    ? storedTheme
    : (supportedThemes.includes(window.appConfig?.theme) ? window.appConfig.theme : 'light');
  applyAutomaticTheme();

  try {
    const response = await fetch('api/user/theme');
    if (!response.ok) throw new Error(`Failed to load theme: ${response.status}`);
    const data = await response.json();
    if (!supportedThemes.includes(storedTheme) && supportedThemes.includes(data.theme)) {
      selectedTheme = data.theme;
      localStorage.setItem('daylight-theme', selectedTheme);
      applyAutomaticTheme();
    }
  } catch (error) {
    console.warn('[WARN] Using locally stored theme:', error);
  }
}

async function selectTheme(theme, explicitSelection = false) {
  if (!supportedThemes.includes(theme)) return;
  selectedTheme = theme;

  try {
    localStorage.setItem('daylight-theme', theme);
  } catch (error) {
    console.warn('[WARN] Could not persist theme locally:', error);
  }

  if (explicitSelection) {
    // A direct tap is an override. Auto mode can be turned back on separately.
    displaySettings.autoNightMode = false;
    persistDisplaySettings();
  }

  applyAutomaticTheme();
  syncDisplaySettingsControls();
  syncThemeControls();

  try {
    const response = await fetch('api/user/theme', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ theme })
    });
    if (!response.ok) throw new Error(`Failed to save theme: ${response.status}`);
  } catch (error) {
    console.warn('[WARN] Theme remains saved on this display only:', error);
  }
}

function applyAutomaticTheme() {
  let resolvedTheme = selectedTheme;
  if (displaySettings.autoNightMode && selectedTheme !== 'dark') {
    const isNight = isTimeWithinRange(
      moment().format('HH:mm'),
      displaySettings.nightModeStart,
      displaySettings.nightModeEnd
    );
    if (isNight) {
      resolvedTheme = selectedTheme === 'light' ? 'dark' : `${selectedTheme}-dark`;
    }
  }
  applyThemeClass(resolvedTheme);
}

function isTimeWithinRange(current, start = '20:00', end = '07:00') {
  if (start === end) return true;
  return start < end
    ? current >= start && current < end
    : current >= start || current < end;
}

function applyThemeClass(theme) {
  const themeClasses = [
    ...supportedThemes.map(item => `theme-${item}`),
    'theme-pastel-dark',
    'theme-forest-dark',
    'theme-ocean-dark',
    'theme-sunset-dark'
  ];

  [document.documentElement, document.body, document.getElementById('app')]
    .filter(Boolean)
    .forEach(element => {
      element.classList.remove(...themeClasses);
      element.classList.add(`theme-${theme}`);
      element.dataset.theme = theme;
    });
  syncThemeControls();
}

function syncThemeControls() {
  document.querySelectorAll('.theme-button[data-theme]').forEach(button => {
    const isActive = button.dataset.theme === selectedTheme;
    button.classList.toggle('active', isActive);
    button.setAttribute('aria-pressed', String(isActive));
  });
}

function syncDisplaySettingsControls() {
  const settingsElements = {
    'auto-night-mode': displaySettings.autoNightMode,
    'night-mode-start': displaySettings.nightModeStart,
    'night-mode-end': displaySettings.nightModeEnd,
    'screen-burn-protection': displaySettings.screenBurnProtection,
    'dim-after-minutes': displaySettings.dimAfterMinutes,
    'display-clock': displaySettings.displayClock
  };

  Object.entries(settingsElements).forEach(([id, value]) => {
    const element = document.getElementById(id);
    if (!element) return;
    if (element.type === 'checkbox') element.checked = Boolean(value);
    else element.value = value;
  });
}

async function persistDisplaySettings() {
  try {
    localStorage.setItem('daylight-display-settings', JSON.stringify(displaySettings));
  } catch (error) {
    console.warn('[WARN] Could not persist display settings locally:', error);
  }

  try {
    const response = await fetch('api/user/display-settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(displaySettings)
    });
    if (!response.ok) throw new Error(`Failed to save display settings: ${response.status}`);
  } catch (error) {
    console.warn('[WARN] Display settings remain saved on this display only:', error);
  }
}

function updateClock() {
  const now = new Date();
  const clockDisplay = document.getElementById('clock-display');
  if (clockDisplay) {
    clockDisplay.textContent = moment(now).format('h:mm A');
  }
  updateTime(now);
  if (syncCalendarDay(now)) refreshCalendarData();
}

function setupModals() {
  // Set up modal close buttons (re-run for all modals each time)
  document.querySelectorAll('.modal-close, .modal-cancel').forEach(button => {
    // Remove existing listeners to prevent duplicates
    button.removeEventListener('click', handleModalClose);
    button.addEventListener('click', handleModalClose);
  });

  // Set up escape key handler for modals
  document.removeEventListener('keydown', handleEscapeKey);
  document.addEventListener('keydown', handleEscapeKey);

  // Set up click outside modal to close
  document.querySelectorAll('.modal').forEach(modal => {
    modal.removeEventListener('click', handleModalBackdropClick);
    modal.addEventListener('click', handleModalBackdropClick);
  });
}

function setupColorAndIconSelectors() {
  document.querySelectorAll('.color-selector').forEach(selector => {
    const input = selector.parentElement.querySelector('input[type="hidden"]');
    if (!input) return;
    const btns = selector.querySelectorAll('.color-option');
    btns.forEach(btn => {
      btn.onclick = (e) => {
        e.preventDefault();
        btns.forEach(b => {
          b.classList.remove('active');
          b.setAttribute('aria-pressed', 'false');
        });
        btn.classList.add('active');
        btn.setAttribute('aria-pressed', 'true');
        input.value = btn.dataset.color;
        if (input.id === 'new-user-color') input.dataset.defaultColor = 'false';
      };
    });
  });

  document.querySelectorAll('.icon-selector').forEach(selector => {
    const input = selector.parentElement.querySelector('input[type="hidden"]');
    if (!input) return;
    const btns = selector.querySelectorAll('.icon-option');
    btns.forEach(btn => {
      btn.onclick = (e) => {
        e.preventDefault();
        btns.forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        input.value = btn.dataset.icon;
      };
    });
  });
}

function handleModalClose(event) {
  const modal = event.target.closest('.modal');
  if (modal) {
    closeModal(modal);
  }
}

function handleEscapeKey(event) {
  if (event.key === 'Escape') {
    if (activeWeatherPopover) {
      closeDailyWeatherPopover();
      return;
    }
    const openModal = document.querySelector('.modal.show');
    if (openModal) {
      closeModal(openModal);
    }
  }
}

function handleModalBackdropClick(event) {
  // Only close if clicking the modal backdrop, not the modal content
  if (event.target.classList.contains('modal')) {
    closeModal(event.target);
  }
}

function closeModal(modal) {
  if (!modal) return;
  if (modal.id === 'app-dialog-modal') {
    settleAppDialog(false);
    return;
  }
  modal.classList.remove('show');

  if (modal.id === 'receipt-crop-modal') clearReceiptCrop();
  if (modal.id === 'face-enrollment-modal') stopFaceEnrollmentCamera();
  if (modal.id === 'parent-check-modal') {
    stopParentCheckCamera();
    parentCheckFlow = null;
    parentCheckPin = '';
  }
  if (modal.id === 'door-check-modal') {
    stopDoorCheckMedia();
    setDoorCheckBackgroundInert(false);
    if (doorCheckLastFocus?.isConnected) doorCheckLastFocus.focus();
    doorCheckLastFocus = null;
  }

  // A game spends time only while its modal is open. Blank the iframe first so
  // audio stops immediately, then end the server session idempotently.
  if (modal.id === 'game-focus-modal') {
    const gameIframe = document.getElementById('game-iframe');
    if (gameIframe) {
      gameIframe.src = 'about:blank';
    }
    if (activeGameSession) void stopActiveGameSession('closed');
  }
  window.setTimeout(() => void syncFaceRecognitionState(), 0);
}

function getCalendarRangeKey(range) {
  return `${(range.start || range.activeStart).getTime()}:${(range.end || range.activeEnd).getTime()}`;
}

function setCalendarSyncState(phase, message) {
  calendarSyncState = { phase, message };
  const status = document.getElementById('calendar-sync-status');
  if (status) {
    status.textContent = message;
    status.dataset.state = phase;
    status.closest('.calendar-toolbar')?.classList.toggle('calendar-sync-error', phase === 'error');
  }
  const button = document.getElementById('calendar-refresh');
  if (button) {
    button.disabled = phase === 'loading';
    button.querySelector('span').textContent = phase === 'loading' ? 'Refreshing…' : 'Refresh';
  }
}

function initializeCalendarRefresh() {
  const button = document.getElementById('calendar-refresh');
  if (!button || button.dataset.initialized) return;
  button.dataset.initialized = 'true';
  button.addEventListener('click', () => void refreshCalendarNow());
  setCalendarSyncState(calendarSyncState.phase, calendarSyncState.message);
}

async function fetchCalendarJson(url) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30000);
  try {
    const response = await fetch(url, { cache: 'no-store', signal: controller.signal });
    if (!response.ok) throw new Error(`Calendar could not update (HTTP ${response.status}).`);
    const result = await response.json();
    if (!Array.isArray(result)) throw new Error('Calendar returned an invalid response.');
    return result;
  } catch (error) {
    if (error.name === 'AbortError') throw new Error('Calendar update timed out.');
    if (error instanceof TypeError) throw new Error('Calendar is unreachable. Check your connection.');
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

function fetchCalendarSnapshot(range) {
  const key = getCalendarRangeKey(range);
  // Filter changes and wake/tab events may overlap. Share one request per range.
  if (calendarEventRequests.has(key)) return calendarEventRequests.get(key);
  const query = new URLSearchParams({ start: range.startStr, end: range.endStr });
  const request = fetchCalendarJson(`api/calendar?${query}`)
    .then(events => {
      const snapshot = { events, updatedAt: Date.now() };
      calendarEventCache.delete(key);
      calendarEventCache.set(key, snapshot);
      if (calendarEventCache.size > 8) calendarEventCache.delete(calendarEventCache.keys().next().value);
      return snapshot;
    })
    .catch(error => {
      console.error('[ERROR] Calendar update failed:', error);
      const cached = calendarEventCache.get(key);
      if (cached) return { ...cached, error: error.message };
      throw error;
    })
    .finally(() => calendarEventRequests.delete(key));
  calendarEventRequests.set(key, request);
  return request;
}

let calendarAvailabilityRequest = null;
async function refreshCalendarNow() {
  initializeCalendarRefresh();
  if (calendar && calendar.el === document.getElementById('calendar')) {
    calendar.refetchEvents();
    scheduleCalendarSizeUpdate();
    return;
  }
  if (calendarAvailabilityRequest) return calendarAvailabilityRequest;
  setCalendarSyncState('loading', 'Checking connected calendars…');
  calendarAvailabilityRequest = refreshCalendarAvailability().then(hasCalendars => {
    if (hasCalendars) setupCalendar();
  }).finally(() => { calendarAvailabilityRequest = null; });
  return calendarAvailabilityRequest;
}

function setupCalendar() {
  const calendarEl = document.getElementById('calendar');
  if (!calendarEl) {
    console.error('[ERROR] Calendar element not found, retrying in 500ms...');
    // Retry after a delay
    setTimeout(() => {
      setupCalendar();
    }, 500);
    return;
  }

  // A Turbo frame reload replaces the element; an instance bound to the old
  // element cannot render into the new frame.
  if (calendar && calendar.el !== calendarEl) {
    calendar.destroy();
    calendar = null;
    disconnectCalendarSizeObserver();
  }

  initializeCalendarRefresh();
  if (calendar) {
    console.log('[DEBUG] Calendar already initialized, updating size');
    scheduleCalendarSizeUpdate();
    return;
  }

  console.log('[DEBUG] Setting up FullCalendar...');

  // Check if FullCalendar is available
  if (typeof FullCalendar === 'undefined') {
    console.error('[ERROR] FullCalendar library not loaded');
    setCalendarSyncState('error', 'Calendar could not start. Check your connection, then tap Refresh or reload the page.');
    return;
  }

  try {
    if (!calendarEl.classList.contains('fc')) calendarEl.innerHTML = '';
    calendar = new FullCalendar.Calendar(calendarEl, {
      initialView: getStoredCalendarView(),
      headerToolbar: false,
      buttonText: {
        day: 'Day',
        week: 'Week',
        month: 'Month'
      },
      // Hourly gridlines, not the 30-minute default: 18 rows fit any panel height,
      // where 36 rows forced FullCalendar's internal scroller on a short screen.
      // slotDuration only governs the gridlines and labels - an event still renders
      // at its exact start offset and exact duration height.
      slotMinTime: '06:00:00',
      slotMaxTime: '24:00:00',
      slotDuration: '01:00:00',
      slotLabelInterval: '01:00:00',
      allDaySlot: true,
      nowIndicator: true,
      slotEventOverlap: false,
      height: '100%',
      expandRows: true,
      loading: function (isLoading) {
        const el = document.getElementById('calendar');
        if (el) el.setAttribute('aria-busy', String(isLoading));
      },
      events: function (fetchInfo, successCallback, failureCallback) {
        const requestId = ++calendarFetchSequence;
        const key = getCalendarRangeKey(fetchInfo);
        const cached = calendarEventCache.get(key);
        setCalendarSyncState('loading', cached ? 'Updating events…' : 'Loading events…');
        fetchCalendarSnapshot(fetchInfo)
          .then(snapshot => {
            const events = snapshot.events;
            const filtered = events.filter(e => {
              // Labels and unassigned sources stay visible; profile toggles filter people only.
              const profileIds = Array.isArray(e.profileIds) ? e.profileIds : (e.userId ? [e.userId] : []);
              if (profileIds.length === 0 || !calendarUserFiltersReady) return true;
              return profileIds.some(profileId => activeCalendarUsers.has(profileId));
            }).map(e => ({ ...e }));

            const neutralColor = getNeutralCalendarColor();

            // The same destination identity determines color in day, week, and month views.
            filtered.forEach(e => {
              const profileIds = Array.isArray(e.profileIds) ? e.profileIds : (e.userId ? [e.userId] : []);
              if (profileIds.length > 0) {
                const user = allCalendarUsers.find(u => u.id === profileIds[0]);
                if (user && user.color) {
                  e.backgroundColor = user.color;
                  e.borderColor = user.color;
                }
                if (profileIds.length > 1) {
                  e.classNames = [...(e.classNames || []), 'calendar-event-multi-profile'];
                }
              } else if (e.labelId && e.labelColor) {
                const labelColor = getValidCalendarColor(e.labelColor, neutralColor);
                e.backgroundColor = labelColor;
                e.borderColor = labelColor;
                e.classNames = [...(e.classNames || []), 'calendar-event-label'];
              } else {
                e.backgroundColor = neutralColor;
                e.borderColor = neutralColor;
                e.classNames = [...(e.classNames || []), 'calendar-event-unassigned'];
              }
              e.textColor = getReadableCalendarTextColor(e.backgroundColor);
            });

            successCallback(filtered);
            if (requestId === calendarFetchSequence) {
              const updated = new Date(snapshot.updatedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
              const empty = events.length === 0 ? 'No events in this period. '
                : filtered.length === 0 ? 'No events match the selected people. ' : '';
              setCalendarSyncState(snapshot.error ? 'error' : 'ready', snapshot.error
                ? `${snapshot.error} Showing saved events from ${updated}. Tap Refresh to retry.`
                : `${empty}Updated ${updated}`);
            }
          })
          .catch(err => {
            console.error('[ERROR] Failed to fetch calendar events:', err);
            failureCallback(err);
            if (requestId === calendarFetchSequence) {
              setCalendarSyncState('error', `${err.message} Tap Refresh to retry.`);
            }
          });
      },
      eventClick: function (info) {
        showEventDetails(info.event);
        info.jsEvent.preventDefault();
      },
      datesSet: function (info) {
        closeDailyWeatherPopover();
        if (['timeGridDay', 'timeGridWeek', 'dayGridMonth'].includes(info.view.type)) {
          try {
            localStorage.setItem('daylight-calendar-view', info.view.type);
          } catch (error) {
            console.warn('[WARN] Could not persist calendar view:', error);
          }
        }
        updateCalendarTopbar();
      },
      eventDisplay: 'block',
      dayMaxEvents: 3,
      moreLinkClick: 'popover',
      nowIndicator: true,
      scrollTime: '08:00:00',
      eventTimeFormat: {
        hour: 'numeric',
        minute: '2-digit',
        omitZeroMinute: false,
        meridiem: 'short'
      }
    });

    calendarCurrentDay = getLocalCalendarDay(new Date());
    calendar.render();
    initializeCalendarTopbar();
    updateCalendarTopbar();
    observeCalendarSize(calendarEl);
    scheduleCalendarSizeUpdate();

    startCalendarAutoRefresh();
    console.log('[DEBUG] FullCalendar rendered successfully');

    // Turbo can finish a frame's render one task after the calendar is built.
    // Queue a second visibility-aware pass rather than caching a zero-height view.
    setTimeout(() => {
      scheduleCalendarSizeUpdate();
    }, 100);

  } catch (error) {
    console.error('[ERROR] Failed to initialize FullCalendar:', error);
    // Reset calendar variable so it can be retried
    calendar = null;
    setCalendarSyncState('error', 'Calendar could not start. Tap Refresh to retry.');

    // Show error message in calendar container
    calendarEl.innerHTML = `
      <div style="padding: 20px; text-align: center; color: var(--md-error);">
        <h3>Calendar Error</h3>
        <p>Failed to initialize calendar. Tap Retry to try again.</p>
        <button onclick="setupCalendar()" class="btn btn-primary">Retry</button>
      </div>
    `;
  }
}

function scheduleCalendarSizeUpdate() {
  if (calendarSizeAnimationFrame !== null) return;

  calendarSizeAnimationFrame = requestAnimationFrame(() => {
    calendarSizeAnimationFrame = null;

    const calendarEl = document.getElementById('calendar');
    const calendarFrame = calendarEl?.closest('#calendar-content');
    const isVisible = calendarEl
      && calendarEl.isConnected
      && calendarEl.clientWidth > 0
      && calendarEl.clientHeight > 0
      && (!calendarFrame || calendarFrame.classList.contains('active-content'));

    if (!calendar || !isVisible) return;

    calendar.updateSize();
  });
}

function observeCalendarSize(calendarEl) {
  if (!calendarEl || typeof ResizeObserver === 'undefined') return;

  if (calendarSizeObserver) calendarSizeObserver.disconnect();
  calendarLastObservedSize = { width: 0, height: 0 };

  calendarSizeObserver = new ResizeObserver(entries => {
    const entry = entries[0];
    if (!entry || !calendar) return;

    const width = Math.round(entry.contentRect.width);
    const height = Math.round(entry.contentRect.height);
    if (width === calendarLastObservedSize.width && height === calendarLastObservedSize.height) return;

    calendarLastObservedSize = { width, height };
    scheduleCalendarSizeUpdate();
  });

  calendarSizeObserver.observe(calendarEl);
}

function disconnectCalendarSizeObserver() {
  if (calendarSizeObserver) calendarSizeObserver.disconnect();
  calendarSizeObserver = null;
  calendarLastObservedSize = { width: 0, height: 0 };
}

function getStoredCalendarView() {
  try {
    const storedView = localStorage.getItem('daylight-calendar-view');
    if (['timeGridDay', 'timeGridWeek', 'dayGridMonth'].includes(storedView)) return storedView;
  } catch (error) {
    console.warn('[WARN] Could not read saved calendar view:', error);
  }
  return 'timeGridWeek';
}

function initializeCalendarTopbar() {
  const topbar = document.querySelector('.calendar-topbar');
  if (!topbar || topbar.dataset.initialized === 'true') return;
  topbar.dataset.initialized = 'true';

  topbar.addEventListener('click', event => {
    const action = event.target.closest('[data-calendar-action]')?.dataset.calendarAction;
    const view = event.target.closest('[data-calendar-view]')?.dataset.calendarView;
    if (!calendar) return;
    if (action === 'prev') calendar.prev();
    if (action === 'next') calendar.next();
    if (action === 'today') calendar.today();
    if (view) calendar.changeView(view);
  });
}

function updateCalendarTopbar() {
  if (!calendar) return;
  const title = document.getElementById('calendar-view-title');
  if (title) title.textContent = calendar.view.title;
  document.querySelectorAll('[data-calendar-view]').forEach(button => {
    button.setAttribute('aria-pressed', String(button.dataset.calendarView === calendar.view.type));
  });
}

function getNeutralCalendarColor() {
  return getComputedStyle(document.documentElement)
    .getPropertyValue('--md-on-surface-variant')
    .trim() || '#5f6368';
}

function getValidCalendarColor(color, fallback = getNeutralCalendarColor()) {
  return typeof color === 'string' && window.CSS && CSS.supports('color', color)
    ? color
    : fallback;
}

function parseColorChannels(color) {
  const value = String(color || '').trim();
  const hex = value.match(/^#([0-9a-f]{6})$/i);
  if (hex) {
    return [0, 2, 4].map(offset => parseInt(hex[1].slice(offset, offset + 2), 16));
  }
  const rgb = value.match(/^rgba?\(\s*(\d+)\D+(\d+)\D+(\d+)/i);
  return rgb ? [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])] : null;
}

function relativeLuminance(color) {
  const channels = parseColorChannels(color);
  if (!channels) return null;
  const linear = channels.map(channel => {
    const normalized = channel / 255;
    return normalized <= 0.03928
      ? normalized / 12.92
      : Math.pow((normalized + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

function getReadableCalendarTextColor(backgroundColor) {
  const styles = getComputedStyle(document.documentElement);
  const dark = styles.getPropertyValue('--md-contrast-dark').trim();
  const light = styles.getPropertyValue('--md-contrast-light').trim();
  const backgroundLum = relativeLuminance(backgroundColor);
  const darkLum = relativeLuminance(dark);
  const lightLum = relativeLuminance(light);
  if ([backgroundLum, darkLum, lightLum].some(value => value === null)) {
    return 'var(--md-on-surface)';
  }
  const contrast = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  return contrast(backgroundLum, darkLum) > contrast(backgroundLum, lightLum)
    ? dark
    : light;
}

function openCalendarConnectionSettings() {
  const settingsTab = document.querySelector('.tab-item[data-tab-target="settings-content"]');
  if (settingsTab) {
    settingsTab.click();
  }

  setTimeout(() => {
    const connectionSettings = document.getElementById('calendar-connection-settings');
    if (connectionSettings) {
      connectionSettings.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    const appleIdInput = document.getElementById('caldav-apple-id');
    if (appleIdInput) appleIdInput.focus({ preventScroll: true });
  }, 200);
}

function openUserManagementSettings() {
  const settingsTab = document.querySelector('.tab-item[data-tab-target="settings-content"]');
  if (settingsTab) settingsTab.click();

  setTimeout(() => {
    const userSettings = document.getElementById('user-management-settings');
    if (userSettings) {
      userSettings.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, 200);
}

async function refreshCalendarAvailability() {
  const calendarEl = document.getElementById('calendar');
  if (!calendarEl) return false;

  try {
    const calendars = await fetchCalendarJson('api/ha/calendars');
    const hasCalendars = Array.isArray(calendars) && calendars.length > 0;
    const calendarFrame = calendarEl.closest('#calendar-content');
    const toolbar = calendarFrame ? calendarFrame.querySelector('.calendar-users') : null;
    const footer = calendarFrame ? calendarFrame.querySelector('footer') : null;

    if (!hasCalendars) {
      if (calendar) {
        calendar.destroy();
        calendar = null;
        disconnectCalendarSizeObserver();
      }

      if (toolbar) toolbar.hidden = true;
      if (footer) footer.hidden = true;
      calendarEl.classList.add('calendar-empty-container');
      const title = document.getElementById('calendar-view-title');
      if (title) title.textContent = 'Calendar';
      setCalendarSyncState('ready', 'No calendars connected.');
      calendarEl.innerHTML = `
        <div class="calendar-empty-state">
          <i class="material-icons" aria-hidden="true">event_busy</i>
          <h2>No calendars connected</h2>
          <p>Connect a calendar in Settings to start seeing events here.</p>
          <button type="button" class="btn btn-primary" id="open-calendar-settings">
            <i class="material-icons" aria-hidden="true">settings</i>
            Open Settings
          </button>
        </div>
      `;
      document.getElementById('open-calendar-settings')
        ?.addEventListener('click', openCalendarConnectionSettings);
      return false;
    }

    if (toolbar) toolbar.hidden = false;
    if (footer) footer.hidden = false;
    if (calendarEl.classList.contains('calendar-empty-container')) {
      calendarEl.classList.remove('calendar-empty-container');
      calendarEl.innerHTML = '';
    }
    return true;
  } catch (err) {
    console.error('[ERROR] Failed to check calendar availability:', err);
    setCalendarSyncState('error', `${err.message} Tap Refresh to retry.`);
    return false;
  }
}

// Screen dimming functionality
function resetInactivityTimer() {
  // Clear existing timer
  if (inactivityTimer) {
    clearTimeout(inactivityTimer);
  }

  // If screen burn protection is enabled, set new timer
  if (displaySettings.screenBurnProtection) {
    const dimAfterMs = displaySettings.dimAfterMinutes * 60 * 1000;
    inactivityTimer = setTimeout(dimScreen, dimAfterMs);
  }

  // If screen is dimmed, wake it up
  const screenDimmer = document.getElementById('screen-dimmer');
  if (screenDimmer && screenDimmer.classList.contains('active')) {
    wakeScreen();
  }
}

function dimScreen() {
  // Only proceed if screen burn protection is enabled
  if (!displaySettings.screenBurnProtection) return;

  const screenDimmer = document.getElementById('screen-dimmer');
  screenDimmer?.classList.add('active');
  console.log('[INFO] Screen dimmed to prevent burn-in');
}

function wakeScreen() {
  const screenDimmer = document.getElementById('screen-dimmer');
  screenDimmer?.classList.remove('active');
  resetInactivityTimer();
}

// Fetch display settings
async function fetchDisplaySettings() {
  let localSettings = {};
  try {
    localSettings = JSON.parse(localStorage.getItem('daylight-display-settings') || '{}');
    displaySettings = { ...displaySettings, ...localSettings };
  } catch (error) {
    console.warn('[WARN] Could not read local display settings:', error);
  }

  try {
    const response = await fetch('api/user/display-settings');
    if (!response.ok) throw new Error(`Failed to load display settings: ${response.status}`);

    const settings = await response.json();
    // Per-display storage takes precedence when Home Assistant helpers are
    // unavailable or have not yet caught up with the latest wall-display tap.
    displaySettings = { ...displaySettings, ...settings, ...localSettings };

    console.log('[INFO] Loaded display settings:', displaySettings);
  } catch (error) {
    console.error('[ERROR] Failed to load display settings:', error);
  }

  document.getElementById('clock-display')
    ?.classList.toggle('active', Boolean(displaySettings.displayClock));
  if (displaySettings.screenBurnProtection) resetInactivityTimer();
  syncDisplaySettingsControls();
  applyAutomaticTheme();
}

// Update time display
function updateTime(now = new Date()) {
  // Format time based on configuration
  let timeFormat = 'h:mm A';
  if (window.appConfig && window.appConfig.time_format === '24h') {
    timeFormat = 'HH:mm';
  }

  const timeStr = moment(now).format(timeFormat);
  const dateStr = moment(now).format('dddd, MMMM D, Y');

  const currentTime = document.getElementById('current-time');
  const currentDate = document.getElementById('current-date');

  if (currentTime) {
    currentTime.textContent = timeStr;
  }

  if (currentDate) {
    currentDate.textContent = dateStr;
  }
}

// Fetch weather data
function fetchWeather() {
  if (!window.appConfig || !window.appConfig.show_weather) {
    const weatherContainer = document.getElementById('weather-container');
    if (weatherContainer) {
      weatherContainer.style.display = 'none';
    }
    return;
  }

  // Ensure weather container is potentially visible if weather is shown
  const weatherContainerElement = document.getElementById('weather-container');
  if (weatherContainerElement) {
    weatherContainerElement.style.display = 'flex';
    // Add loading indicator
    weatherContainerElement.innerHTML = '<div class="loading"><i class="material-icons spin">refresh</i> Loading weather...</div>';
  }

  fetch('api/weather')
    .then(response => {
      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`);
      }
      return response.json();
    })
    .then(apiResponse => {
      console.log('[DEBUG] Weather data received from /api/weather:', JSON.stringify(apiResponse, null, 2));

      if (apiResponse.enabled === false) {
        console.log('[INFO] Weather display is disabled by API.');
        if (weatherContainerElement) {
          weatherContainerElement.style.display = 'none';
        }
        return;
      }

      if (apiResponse.error) {
        console.error('[ERROR] API returned an error for weather:', apiResponse.error);
        displayWeatherError(apiResponse.error);
        return;
      }

      let haStateObject = null;
      let forecastArrayFromAPI = [];

      console.log('[DEBUG] Checking apiResponse.current:', apiResponse.current);
      if (apiResponse.current && typeof apiResponse.current === 'object') {
        haStateObject = apiResponse.current;
        console.log('[DEBUG] Using apiResponse.current as haStateObject:', JSON.stringify(haStateObject, null, 2));

        // Check if the entity is simply missing from Home Assistant
        if (haStateObject.message === 'Entity not found.') {
          displayWeatherError(`Setup Weather Integration in HA`);
          return;
        }

        // Check if current state is error or unavailable
        if (haStateObject.state === 'unavailable' || haStateObject.state === 'error') {
          displayWeatherError(`Weather data ${haStateObject.state}: ${apiResponse.error || 'Service unavailable'}`);
          return;
        }

        if (apiResponse.forecast && Array.isArray(apiResponse.forecast)) {
          forecastArrayFromAPI = apiResponse.forecast;
        } else if (haStateObject.attributes && haStateObject.attributes.forecast && Array.isArray(haStateObject.attributes.forecast)) {
          forecastArrayFromAPI = haStateObject.attributes.forecast;
        }
      } else if (apiResponse.attributes && apiResponse.state) {
        // Fallback for when apiResponse itself is the HA state object
        console.warn('[WARN] Weather API returned HA state object directly (i.e., apiResponse is the state object).');
        haStateObject = apiResponse;
        console.log('[DEBUG] Using apiResponse itself as haStateObject:', JSON.stringify(haStateObject, null, 2));
        if (haStateObject.attributes && haStateObject.attributes.forecast && Array.isArray(haStateObject.attributes.forecast)) {
          forecastArrayFromAPI = haStateObject.attributes.forecast;
        }
      } else {
        console.error('[ERROR] Could not determine the Home Assistant state object from the API response structure.', JSON.stringify(apiResponse, null, 2));
        displayWeatherError('Unexpected weather data format.');
        return;
      }

      if (!haStateObject || typeof haStateObject.attributes !== 'object') {
        console.error('[ERROR] haStateObject is invalid or missing attributes. haStateObject:', JSON.stringify(haStateObject, null, 2));
        displayWeatherError('Weather data format error (no attributes).');
        return;
      }

      const attributes = haStateObject.attributes || {};

      // Get temperature with better handling of null/undefined cases
      const tempValue = attributes.temperature !== undefined ? attributes.temperature : null;
      // Only round the temperature if it's a number
      const temp = tempValue !== null ? Math.round(tempValue) : '-';
      const condition = attributes.condition || haStateObject.state || 'unknown';

      console.log('[DEBUG] Current weather interpreted:', { temp, condition });

      window.currentWeather = { temp, condition };

      if (forecastArrayFromAPI.length === 0 && attributes.forecast && Array.isArray(attributes.forecast)) {
        forecastArrayFromAPI = attributes.forecast;
      }

      weatherForecastData = preprocessWeatherData(forecastArrayFromAPI || []);
      weatherTemperatureUnit = attributes.temperature_unit || '°';
      weatherPrecipitationUnit = attributes.precipitation_unit || '';
      console.log('[DEBUG] Processed weather forecast data:', weatherForecastData);

      updateCurrentWeatherDisplay(temp, condition);
      refreshDailyWeatherIcons();
    })
    .catch(error => {
      console.error('[ERROR] Error fetching or processing weather data:', error.message, error.stack);
      displayWeatherError('Failed to load weather.');
    });
}

// Helper function to display errors in the weather container
function displayWeatherError(message) {
  const weatherContainer = document.getElementById('weather-container');
  if (weatherContainer) {
    // Clear any previous content (like loading indicators or old data)
    weatherContainer.innerHTML = `
      <div class="weather-error">
        <div class="temp">--°</div>
        <div class="condition"><i class="material-icons">error</i></div>
        <div class="error-message">${message}</div>
      </div>
    `;
    weatherContainer.style.display = 'flex'; // Ensure it's visible
  }
  // Clear any existing weather icons from calendar and global stores
  weatherForecastData = [];
  window.currentWeather = null;
  refreshDailyWeatherIcons();
}

// Process weather data to ensure consistent format
function preprocessWeatherData(forecastData) {
  if (!forecastData || !Array.isArray(forecastData) || forecastData.length === 0) {
    console.log('[DEBUG] No forecast data to process');
    return [];
  }

  console.log('[DEBUG] Processing forecast data:', forecastData);

  return forecastData.map(entry => {
    if (!entry) return null;

    // Create a standardized forecast entry
    return {
      datetime: entry.datetime || entry.date || null,
      condition: entry.condition || entry.state || 'unknown',
      temperature: entry.temperature ?? entry.temp ?? null,
      templow: entry.templow ?? entry.min_temp ?? null,
      humidity: entry.humidity ?? null,
      precipitation: entry.precipitation ?? null,
      precipitationProbability: entry.precipitation_probability ?? null
    };
  }).filter(entry => entry && entry.datetime); // Filter out invalid entries
}

// Update the current weather display in the top-right corner
function updateCurrentWeatherDisplay(temp, condition) {
  console.log('[DEBUG] Updating current weather display:', temp, condition);

  const weatherContainer = document.getElementById('weather-container');

  if (!weatherContainer) {
    console.error('[ERROR] Weather container not found in DOM');
    return;
  }

  // Clear any previous content (like error messages or loading indicators)
  weatherContainer.innerHTML = '';

  // Create structure elements if they don't exist
  const tempDiv = document.createElement('div');
  tempDiv.className = 'temp';
  weatherContainer.appendChild(tempDiv);

  const conditionDiv = document.createElement('div');
  conditionDiv.className = 'condition';
  weatherContainer.appendChild(conditionDiv);

  const conditionIcon = document.createElement('i');
  conditionIcon.className = 'material-icons';
  conditionDiv.appendChild(conditionIcon);

  // Update temperature - handle non-numeric values
  if (temp === null || temp === undefined || temp === '-') {
    tempDiv.textContent = '--°';
  } else {
    tempDiv.textContent = `${temp}°`;
  }
  console.log('[DEBUG] Updated temperature display to:', tempDiv.textContent);

  conditionIcon.textContent = getWeatherMaterialIcon(condition);
  console.log('[DEBUG] Updated weather icon to:', conditionIcon.textContent);
}

function getWeatherMaterialIcon(condition) {
  const iconMap = {
    'clear-night': 'nights_stay',
    'cloudy': 'cloud',
    'fog': 'foggy',
    'hail': 'grain',
    'lightning': 'flash_on',
    'lightning-rainy': 'thunderstorm',
    'partlycloudy': 'cloud_queue',
    'pouring': 'wb_cloudy',
    'rainy': 'water_drop',
    'snowy': 'ac_unit',
    'snowy-rainy': 'snowing',
    'sunny': 'wb_sunny',
    'windy': 'air',
    'windy-variant': 'air',
    'exceptional': 'warning',
    'unavailable': 'help',
    'error': 'error'
  };
  return iconMap[condition] || 'cloud';
}

// Stub functions to prevent errors
function fetchCalendarEvents() {
  console.log('[INFO] fetchCalendarEvents called - fetching calendar events');

  // Events are loaded directly by FullCalendar via the events URL configuration:
  // events: 'api/calendar'

  if (calendar) {
    calendar.refetchEvents();
    console.log('[INFO] Triggered calendar event refetch');
  }
}

async function loadUserToggles() {
  console.log('[INFO] loadUserToggles called - loading user toggles');

  const userTogglesContainer = document.getElementById('user-toggles');
  if (!userTogglesContainer) return;

  try {
    const [usersResponse, starsResponse] = await Promise.all([fetch('api/users'), fetch('api/stars')]);
    if (!usersResponse.ok) throw new Error('Failed to load users');

    allCalendarUsers = await usersResponse.json();
    const stars = starsResponse.ok ? await starsResponse.json() : { profiles: [] };
    const starBalances = new Map((stars.profiles || []).map(profile => [profile.id, Number(profile.balance) || 0]));

    // Automatically enable all users initially if none are set
    if (activeCalendarUsers.size === 0 && allCalendarUsers.length > 0) {
      allCalendarUsers.forEach(u => activeCalendarUsers.add(u.id));
    }
    calendarUserFiltersReady = true;

    userTogglesContainer.innerHTML = '';

    if (allCalendarUsers.length === 0) {
      userTogglesContainer.innerHTML = '<span class="no-users-msg">No people filters</span>';
      return;
    }

    allCalendarUsers.forEach(user => {
      const btn = document.createElement('button');
      const isActive = activeCalendarUsers.has(user.id);

      btn.type = 'button';
      btn.className = 'user-toggle ' + (isActive ? 'active' : '');
      btn.innerHTML =
          `<span class="user-toggle-initials">${escapeHtml(getProfileInitials(user.name))}</span>` +
          `<span class="user-toggle-name">${escapeHtml(user.name || 'Unnamed')}</span>` +
          (starBalances.get(user.id) > 0 ? `<span class="user-toggle-stars" aria-label="${starBalances.get(user.id)} stars">★${escapeHtml(String(starBalances.get(user.id)))}</span>` : '');
      btn.setAttribute('aria-pressed', String(isActive));
      btn.setAttribute('aria-label', `${isActive ? 'Hide' : 'Show'} events for ${user.name || 'unnamed profile'}`);
      btn.style.setProperty('--profile-color', getValidCalendarColor(user.color));
      btn.style.setProperty('--profile-text-color', getReadableCalendarTextColor(getValidCalendarColor(user.color)));

      btn.addEventListener('click', () => {
        if (activeCalendarUsers.has(user.id)) {
          activeCalendarUsers.delete(user.id);
          btn.classList.remove('active');
          btn.setAttribute('aria-pressed', 'false');
          btn.setAttribute('aria-label', `Show events for ${user.name || 'unnamed profile'}`);
        } else {
          activeCalendarUsers.add(user.id);
          btn.classList.add('active');
          btn.setAttribute('aria-pressed', 'true');
          btn.setAttribute('aria-label', `Hide events for ${user.name || 'unnamed profile'}`);
        }

        // Trigger calendar refetch to apply filters
        if (calendar) {
          calendar.refetchEvents();
        }
      });

      userTogglesContainer.appendChild(btn);
    });
  } catch (err) {
    console.error('[ERROR] Error loading user toggles:', err);
  }
}

async function fetchAndDisplayChores() {
  console.log('[INFO] fetchAndDisplayChores called - fetching and displaying chores');

  const choreBoard = document.getElementById('chore-board');
  if (!choreBoard || choreBoard.dataset.dragging === 'true' || choreBoard.dataset.moving === 'true') return;

  try {
    const response = await fetch('api/chores');
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Failed to fetch chores');
    const chores = data.items || [];
    const entityId = data.entityId;

    choreBoardSnapshot = { chores, entityId };
    renderChoreBoard(chores, entityId);
    loadStarsAndRewards();
    loadRoutines();

  } catch (error) {
    console.error('[ERROR] Error fetching chores:', error);
    choreBoard.innerHTML = `<div class="error-message">Failed to load chores: ${escapeHtml(error.message)}</div>`;
  }
}

function choreMatchesProfileFilter(chore) {
  const assigned = chore.assignedProfileIds || [];
  return !assigned.length || assigned.some(id => !hiddenChoreProfileIds.has(id));
}

function renderChoreBoard(allChores, entityId) {
  const choreBoard = document.getElementById('chore-board');
  if (!choreBoard) return;
  const chores = allChores.filter(choreMatchesProfileFilter);
  // Create kanban board lanes
  // HA Todo items have status: 'needs_action' or 'completed'
  const lanes = [
    { id: 'up-for-grabs', title: 'Up for Grabs', chores: chores.filter(chore => chore.status === 'needs_action' && chore.upForGrabs === true && !(chore.assignedProfileIds || []).length) },
    { id: 'needs_action', title: 'To Do', chores: chores.filter(chore => chore.status === 'needs_action' && !(chore.upForGrabs === true && !(chore.assignedProfileIds || []).length)) },
    { id: 'completed', title: 'Done', chores: chores.filter(chore => chore.status === 'completed') }
  ];

  let boardHTML = '';
  lanes.forEach(lane => {
    const laneChores = lane.chores.filter(chore => showCompletedChores || lane.id !== 'completed');

    boardHTML += `
      <div class="kanban-lane" data-lane="${lane.id}">
        <div class="lane-header">
          <h3>${lane.title}</h3>
          <span class="lane-count">${laneChores.length}</span>
        </div>
        <div class="lane-content">
          ${laneChores.map(chore => `
            <article class="chore-card" data-chore-id="${escapeHtml(chore.uid || chore.summary)}" data-status="${escapeHtml(chore.status)}" tabindex="0" aria-label="View details for ${escapeHtml(chore.summary)}">
              <div class="chore-header">
                <div class="chore-title">${escapeHtml(chore.summary)}</div>
                <button type="button" class="chore-toggle-btn" data-chore-toggle data-chore-id="${escapeHtml(chore.uid || chore.summary)}" data-status="${escapeHtml(chore.status)}" data-entity-id="${escapeHtml(entityId || '')}" aria-label="${chore.status === 'completed' ? 'Mark incomplete' : 'Mark complete'}: ${escapeHtml(chore.summary)}">
                  <i class="material-icons">${chore.status === 'completed' ? 'check_box' : 'check_box_outline_blank'}</i>
                </button>
              </div>
              <div class="chore-meta">
                ${renderChoreProfiles(chore.assignedProfileIds || [])}
                <span class="chore-stars"><i class="material-icons" aria-hidden="true">stars</i> ${Number(chore.starValue) || 1}</span>
                ${(chore.nextDueDate || chore.dueDate || chore.due) ? `<span class="chore-due">${chore.nextDueDate ? 'Next due' : 'Due'}: ${escapeHtml(formatChoreDueDate(chore.nextDueDate || chore.dueDate || chore.due))}</span>` : ''}
                ${renderChoreRepeat(chore)}
                ${renderChoreProgress(chore)}
              </div>
            </article>
          `).join('')}
        </div>
      </div>
    `;
  });

  choreBoard.innerHTML = boardHTML;
  console.log('[INFO] Chore board populated with real data');
  choreBoard.onclick = async event => {
    if (event.target.closest('[data-chore-actions], .chore-drag-handle')) return;
    const claimButton = event.target.closest('[data-claim-chore]');
    if (claimButton) return openClaimChore(claimButton.dataset.claimChore, chores.find(chore => chore.uid === claimButton.dataset.claimChore));
    const releaseButton = event.target.closest('[data-release-chore]');
    if (releaseButton) {
      releaseButton.disabled = true;
      try { await choreRequest(`api/chores/${encodeURIComponent(releaseButton.dataset.releaseChore)}/release`, { method: 'POST' }); await fetchAndDisplayChores(); } catch (error) { releaseButton.disabled = false; }
      return;
    }
    const button = event.target.closest('[data-chore-toggle]');
    if (button) {
      const newStatus = button.dataset.status === 'completed' ? 'needs_action' : 'completed';
      button.disabled = true;
      try {
        const response = await fetch(`api/chores/${encodeURIComponent(button.dataset.choreId)}`, {
          method: 'PATCH', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: newStatus, entityId: button.dataset.entityId })
        });
        if (!response.ok) throw new Error('Unable to update this chore');
        await fetchAndDisplayChores();
      } catch (error) {
        console.error('Error updating chore:', error);
        button.disabled = false;
      }
      return;
    }

    const card = event.target.closest('.chore-card');
    if (card) openChoreDetail(chores.find(chore => (chore.uid || chore.summary) === card.dataset.choreId), entityId);
  };
  choreBoard.onkeydown = event => {
    const card = event.target.closest('.chore-card');
    if (!card || event.target !== card || !['Enter', ' '].includes(event.key)) return;
    event.preventDefault();
    openChoreDetail(chores.find(chore => (chore.uid || chore.summary) === card.dataset.choreId), entityId);
  };
  setupChoreBoardControls(choreBoard, chores.filter(chore => showCompletedChores || chore.status !== 'completed'), entityId);
  updateChoreProfileFilters();
}

function updateChoreProfileFilters() {
  const content = document.getElementById('stars-rewards-content');
  if (!content) return;
  content.querySelectorAll('[data-chore-profile-filter]').forEach(button => {
    const active = !hiddenChoreProfileIds.has(button.dataset.choreProfileFilter);
    button.setAttribute('aria-pressed', String(active));
    button.closest('.profile-stars').classList.toggle('is-filtered-out', !active);
    button.querySelector('.chore-filter-check').textContent = active ? 'check_box' : 'check_box_outline_blank';
  });
  const everyone = document.getElementById('chore-filter-everyone');
  everyone?.setAttribute('aria-pressed', String(!hiddenChoreProfileIds.size));
  const status = document.getElementById('chore-filter-status');
  if (status && choreBoardSnapshot) {
    const count = choreBoardSnapshot.chores.filter(chore => choreMatchesProfileFilter(chore) && (showCompletedChores || chore.status !== 'completed')).length;
    const selected = choreProfiles.filter(profile => !hiddenChoreProfileIds.has(profile.id)).length;
    status.textContent = `${count} ${count === 1 ? 'chore' : 'chores'} shown · ${!hiddenChoreProfileIds.size ? 'Everyone' : !selected ? 'Unassigned only' : `${selected} of ${choreProfiles.length} people`}`;
  }
}

function toggleChoreProfileFilter(profileId) {
  const board = document.getElementById('chore-board');
  if (board?.dataset.dragging === 'true' || board?.dataset.moving === 'true') return;
  if (profileId === null) hiddenChoreProfileIds.clear();
  else if (hiddenChoreProfileIds.has(profileId)) hiddenChoreProfileIds.delete(profileId);
  else hiddenChoreProfileIds.add(profileId);
  choreLanePages.clear();
  choreBoardFocusUid = null;
  if (choreBoardSnapshot) renderChoreBoard(choreBoardSnapshot.chores, choreBoardSnapshot.entityId);
  else updateChoreProfileFilters();
}

function formatChoreDueDate(value) {
  const date = moment(value);
  return date.isValid() ? date.format('MMM D') : String(value || '');
}

function renderChoreProfiles(profileIds) {
  const profiles = profileIds.map(id => choreProfiles.find(profile => profile.id === id)).filter(Boolean);
  if (!profiles.length) return '<span class="chore-unassigned">Unassigned</span>';
  return `<span class="chore-assignees">${profiles.map(profile => `<span class="chore-assignee" title="${escapeHtml(profile.name)}" style="--profile-color:${escapeHtml(getValidCalendarColor(profile.color))}">${escapeHtml(getProfileInitials(profile.name))}</span><span class="chore-owner-name">${escapeHtml(profile.name || 'Unnamed')}</span>`).join('')}</span>`;
}

function renderChoreProgress(chore) {
  const subtasks = [...(chore.subtasks || [])].sort((a, b) => a.position - b.position);
  const done = subtasks.filter(subtask => subtask.checked).length;
  if (!subtasks.length) return '';
  return `<span class="chore-progress" aria-label="${done} of ${subtasks.length} steps complete"><i class="material-icons" aria-hidden="true">format_list_bulleted</i> ${done}/${subtasks.length}</span>`;
}

function choreRequest(url, options = {}) {
  return fetch(url, { ...options, headers: { 'Content-Type': 'application/json', ...(options.headers || {}) } }).then(async response => {
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'Unable to update this chore');
    return data;
  });
}

function setupChoreScheduleFields(form, dateName, repeatName) {
  const date = form.elements[dateName];
  const repeat = form.elements[repeatName];
  const dateLabel = form.querySelector(`label[for="${date.id}"]`);
  const update = () => {
    date.required = repeat.value !== 'none';
    if (dateLabel) dateLabel.textContent = date.required ? 'First due date' : 'Due date';
    if (date.required && !date.value) {
      const now = new Date();
      date.value = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    }
  };
  repeat.onchange = update;
  update();
}

function renderChoreRepeat(chore) {
  const label = { daily: 'Every day', weekdays: 'Weekdays', weekly: 'Every week', monthly: 'Every month' }[chore.recurrence?.frequency];
  return label ? `<span class="chore-repeat"><i class="material-icons" aria-hidden="true">repeat</i> ${label}</span>` : '';
}

function openChoreDetail(chore, entityId) {
  const modal = document.getElementById('chore-detail-modal');
  const title = document.getElementById('chore-detail-title');
  const content = document.getElementById('chore-detail-content');
  if (!chore || !modal || !title || !content) return;

  const uid = chore.uid || chore.summary;
  const subtasks = [...(chore.subtasks || [])].sort((a, b) => a.position - b.position);
  const done = subtasks.filter(subtask => subtask.checked).length;
  title.textContent = chore.summary || 'Chore details';
  content.innerHTML = `
    <div class="chore-detail-summary">
      <div class="chore-meta">${renderChoreProfiles(chore.assignedProfileIds || [])}<span class="chore-stars"><i class="material-icons" aria-hidden="true">stars</i> ${Number(chore.starValue) || 1}</span>${renderChoreRepeat(chore)}</div>
      <p class="subtask-summary">${subtasks.length ? `${done}/${subtasks.length} steps complete` : 'No steps yet'}</p>
    </div>
    <form class="chore-schedule-form" data-detail-schedule>
      <h4>Schedule</h4>
      <div class="chore-schedule-fields">
        <div class="form-group"><label for="detail-due-date">Due date</label><input type="date" id="detail-due-date" name="dueDate" value="${escapeHtml(chore.dueDate || (chore.due || '').slice(0, 10))}"></div>
        <div class="form-group"><label for="detail-repeat">Repeat</label><select id="detail-repeat" name="repeat" aria-describedby="detail-schedule-help">${[['none', 'Does not repeat'], ['daily', 'Every day'], ['weekdays', 'Every weekday (Mon–Fri)'], ['weekly', 'Every week'], ['monthly', 'Every month']].map(([value, label]) => `<option value="${value}" ${value === (chore.recurrence?.frequency || 'none') ? 'selected' : ''}>${label}</option>`).join('')}</select></div>
      </div>
      <p id="detail-schedule-help" class="chore-schedule-help">${chore.nextDueDate ? `Returns to To Do on ${escapeHtml(formatChoreDueDate(chore.nextDueDate))}. ` : ''}Completed repeating chores return on their next due date with steps reset. Missed dates stay as one chore.</p>
      <p class="form-error" data-schedule-error role="alert"></p>
      <p class="chore-schedule-help" data-schedule-status role="status"></p>
      <div class="form-actions"><button type="submit" class="btn btn-secondary">Save Schedule</button></div>
    </form>
    <section class="chore-detail-subtasks" aria-label="Subtasks for ${escapeHtml(chore.summary)}">
      ${subtasks.length ? `<ul>${subtasks.map((subtask, index) => `<li class="chore-detail-subtask${subtask.checked ? ' is-checked' : ''}">
        <button type="button" class="btn-icon" data-detail-subtask-toggle="${escapeHtml(subtask.id)}" aria-label="${subtask.checked ? 'Mark incomplete' : 'Mark complete'}: ${escapeHtml(subtask.text)}"><i class="material-icons" aria-hidden="true">${subtask.checked ? 'check_circle' : 'radio_button_unchecked'}</i></button>
        <label class="sr-only" for="detail-subtask-${escapeHtml(subtask.id)}">Edit step</label><input id="detail-subtask-${escapeHtml(subtask.id)}" value="${escapeHtml(subtask.text)}" maxlength="160">
        <div class="subtask-actions"><button type="button" class="btn-icon" data-detail-subtask-save="${escapeHtml(subtask.id)}" aria-label="Save ${escapeHtml(subtask.text)}"><i class="material-icons" aria-hidden="true">save</i></button><button type="button" class="btn-icon" data-detail-subtask-move="${escapeHtml(subtask.id)}" data-direction="up" ${index === 0 ? 'disabled' : ''} aria-label="Move ${escapeHtml(subtask.text)} up"><i class="material-icons" aria-hidden="true">arrow_upward</i></button><button type="button" class="btn-icon" data-detail-subtask-move="${escapeHtml(subtask.id)}" data-direction="down" ${index === subtasks.length - 1 ? 'disabled' : ''} aria-label="Move ${escapeHtml(subtask.text)} down"><i class="material-icons" aria-hidden="true">arrow_downward</i></button><button type="button" class="btn-icon" data-detail-subtask-delete="${escapeHtml(subtask.id)}" aria-label="Delete ${escapeHtml(subtask.text)}"><i class="material-icons" aria-hidden="true">delete</i></button></div>
      </li>`).join('')}</ul>` : ''}
      <form class="subtask-add-form" data-detail-add-subtask><label class="sr-only" for="detail-subtask-new">Add a step</label><input id="detail-subtask-new" name="text" maxlength="160" placeholder="Add a step"><button type="submit" class="btn btn-secondary">Add step</button></form>
    </section>`;
  setupChoreScheduleFields(content.querySelector('[data-detail-schedule]'), 'dueDate', 'repeat');

  setupChoreDetailControls(content, chore, entityId);

  const refresh = async () => {
    await fetchAndDisplayChores();
    const response = await fetch('api/chores');
    if (!response.ok) throw new Error('Unable to refresh this chore');
    const data = await response.json();
    const updated = (data.items || []).find(item => (item.uid || item.summary) === uid);
    if (updated) openChoreDetail(updated, data.entityId || entityId);
    else modal.classList.remove('show');
  };
  content.onclick = async event => {
    const toggle = event.target.closest('[data-detail-subtask-toggle]');
    const save = event.target.closest('[data-detail-subtask-save]');
    const move = event.target.closest('[data-detail-subtask-move]');
    const remove = event.target.closest('[data-detail-subtask-delete]');
    try {
      if (toggle) await choreRequest(`api/chores/${encodeURIComponent(uid)}/subtasks/${encodeURIComponent(toggle.dataset.detailSubtaskToggle)}/toggle`, { method: 'POST' });
      else if (save) {
        const input = document.getElementById(`detail-subtask-${save.dataset.detailSubtaskSave}`);
        if (!input?.value.trim()) return input?.focus();
        await choreRequest(`api/chores/${encodeURIComponent(uid)}/subtasks/${encodeURIComponent(save.dataset.detailSubtaskSave)}`, { method: 'PUT', body: JSON.stringify({ text: input.value }) });
      } else if (move) {
        const ids = subtasks.map(subtask => subtask.id);
        const index = ids.indexOf(move.dataset.detailSubtaskMove);
        const target = move.dataset.direction === 'up' ? index - 1 : index + 1;
        if (target < 0 || target >= ids.length) return;
        [ids[index], ids[target]] = [ids[target], ids[index]];
        await choreRequest(`api/chores/${encodeURIComponent(uid)}/subtasks/reorder`, { method: 'POST', body: JSON.stringify({ orderedIds: ids }) });
      } else if (remove) await choreRequest(`api/chores/${encodeURIComponent(uid)}/subtasks/${encodeURIComponent(remove.dataset.detailSubtaskDelete)}`, { method: 'DELETE' });
      else return;
      await refresh();
    } catch (error) { console.error('Unable to update subtask:', error); }
  };
  content.onsubmit = async event => {
    const scheduleForm = event.target.closest('[data-detail-schedule]');
    if (scheduleForm) {
      event.preventDefault();
      const button = scheduleForm.querySelector('[type="submit"]');
      const error = scheduleForm.querySelector('[data-schedule-error]');
      if (button.disabled) return;
      button.disabled = true;
      error.textContent = '';
      try {
        await choreRequest(`api/chores/${encodeURIComponent(uid)}/schedule`, {
          method: 'PUT',
          body: JSON.stringify({ dueDate: scheduleForm.elements.dueDate.value || null, recurrence: scheduleForm.elements.repeat.value === 'none' ? null : { frequency: scheduleForm.elements.repeat.value } })
        });
        await refresh();
        const status = content.querySelector('[data-schedule-status]');
        status.textContent = 'Schedule saved.';
      } catch (err) { error.textContent = err.message; }
      finally { button.disabled = false; }
      return;
    }
    const form = event.target.closest('[data-detail-add-subtask]');
    if (!form) return;
    event.preventDefault();
    const input = form.elements.text;
    if (!input.value.trim()) return input.focus();
    try { await choreRequest(`api/chores/${encodeURIComponent(uid)}/subtasks`, { method: 'POST', body: JSON.stringify({ text: input.value }) }); await refresh(); } catch (error) { input.setCustomValidity(error.message); input.reportValidity(); input.setCustomValidity(''); }
  };
  modal.classList.add('show');
}

function openClaimChore(uid, chore) {
  const options = document.getElementById('claim-profile-options');
  const error = document.getElementById('claim-chore-error');
  if (!options) return;
  error.textContent = '';
  document.getElementById('claim-chore-message').textContent = `Who is claiming ${chore?.summary || 'this chore'}?`;
  options.innerHTML = choreProfiles.map(profile => `<button type="button" class="claim-profile" data-profile-id="${escapeHtml(profile.id)}" style="--profile-color:${escapeHtml(getValidCalendarColor(profile.color))}"><span>${escapeHtml(getProfileInitials(profile.name))}</span>${escapeHtml(profile.name || 'Unnamed')}</button>`).join('');
  options.onclick = async event => { const button = event.target.closest('[data-profile-id]'); if (!button) return; button.disabled = true; try { await choreRequest(`api/chores/${encodeURIComponent(uid)}/claim`, { method: 'POST', body: JSON.stringify({ profileId: button.dataset.profileId }) }); document.getElementById('claim-chore-modal').classList.remove('show'); await fetchAndDisplayChores(); } catch (err) { error.textContent = err.message; button.disabled = false; } };
  document.getElementById('claim-chore-modal').classList.add('show');
}

async function loadStarsAndRewards() {
  const content = document.getElementById('stars-rewards-content');
  if (!content) return;
  try {
    const [starsResponse, rewardsResponse] = await Promise.all([fetch('api/stars'), fetch('api/rewards')]);
    if (!starsResponse.ok || !rewardsResponse.ok) throw new Error('Unable to load stars and rewards');
    const stars = await starsResponse.json();
    choreProfiles = stars.profiles || choreProfiles;
    choreRewards = (await rewardsResponse.json()).filter(reward => reward.active !== false).sort((a, b) => a.starCost - b.starCost);
    pendingStarAwards = stars.pendingAwards || [];
    renderChoreAssigneeOptions();
    renderStarsAndRewards(stars.profiles || []);
  } catch (error) {
    content.innerHTML = `<div class="error-message">${escapeHtml(error.message)}</div>`;
  }
}

function renderStarsAndRewards(profiles) {
  const content = document.getElementById('stars-rewards-content');
  if (!content) return;
  if (!profiles.length) {
    hiddenChoreProfileIds.clear();
    content.innerHTML = '<p class="stars-empty">Add a profile before awarding stars.</p>';
    if (choreBoardSnapshot) renderChoreBoard(choreBoardSnapshot.chores, choreBoardSnapshot.entityId);
    return;
  }
  const focused = content.contains(document.activeElement) ? document.activeElement : null;
  const focusProfileId = focused?.dataset.choreProfileFilter;
  const focusRewardId = focused?.dataset.rewardId;
  const validIds = new Set(profiles.map(profile => profile.id));
  let filtersChanged = false;
  hiddenChoreProfileIds.forEach(id => {
    if (!validIds.has(id)) { hiddenChoreProfileIds.delete(id); filtersChanged = true; }
  });
  const profilesMarkup = profiles.map(profile => {
    const balance = Number(profile.balance) || 0;
    const redeemableReward = choreRewards.filter(reward => balance >= reward.starCost).at(-1);
    const profileColor = getValidCalendarColor(profile.color);
    return `<article class="profile-stars" style="--profile-color:${escapeHtml(profileColor)};--profile-text-color:${escapeHtml(getReadableCalendarTextColor(profileColor))}">
      <div class="profile-stars-summary"><button type="button" class="chore-profile-filter" data-chore-profile-filter="${escapeHtml(profile.id)}" aria-pressed="${!hiddenChoreProfileIds.has(profile.id)}" aria-controls="chore-board" aria-describedby="chore-filter-help" aria-label="Show chores for ${escapeHtml(profile.name || 'Unnamed')}"><i class="material-icons chore-filter-check" aria-hidden="true">${hiddenChoreProfileIds.has(profile.id) ? 'check_box_outline_blank' : 'check_box'}</i><span class="profile-stars-initials" aria-hidden="true">${escapeHtml(getProfileInitials(profile.name))}</span><span class="profile-stars-name">${escapeHtml(profile.name || 'Unnamed')}</span><span class="profile-stars-balance" aria-label="${balance} stars">★${balance}</span></button>${redeemableReward ? `<button type="button" class="profile-stars-redeem" data-reward-id="${escapeHtml(redeemableReward.id)}" data-profile-id="${escapeHtml(profile.id)}" aria-label="Redeem ${escapeHtml(redeemableReward.name)} for ${escapeHtml(profile.name || 'this profile')}"><i class="material-icons" aria-hidden="true">card_giftcard</i></button>` : ''}</div>
    </article>`;
  }).join('');
  content.innerHTML = profilesMarkup + (choreRewards.length ? '' : '<p class="stars-rewards-empty">No rewards yet.</p>');
  updateChoreProfileFilters();
  if (filtersChanged && choreBoardSnapshot) renderChoreBoard(choreBoardSnapshot.chores, choreBoardSnapshot.entityId);
  if (focusProfileId !== undefined) [...content.querySelectorAll('[data-chore-profile-filter]')].find(button => button.dataset.choreProfileFilter === focusProfileId)?.focus();
  else if (focusRewardId) [...content.querySelectorAll('[data-reward-id]')].find(button => button.dataset.rewardId === focusRewardId && button.dataset.profileId === focused.dataset.profileId)?.focus();
}

function setupStarsAndRewardsHandlers() {
  const manageButton = document.getElementById('manage-rewards-button');
  const adjustButton = document.getElementById('adjust-stars-button');
  const rewardForm = document.getElementById('reward-form');
  const adjustmentForm = document.getElementById('star-adjust-form');
  const settingsForm = document.getElementById('chore-settings-form');
  const rewardContent = document.getElementById('stars-rewards-content');
  const managerList = document.getElementById('reward-manager-list');

  if (manageButton) manageButton.onclick = () => {
    renderRewardManager();
    document.getElementById('reward-manager-modal')?.classList.add('show');
  };
  if (adjustButton) adjustButton.onclick = () => openStarAdjustment();
  document.getElementById('chore-settings-button').onclick = openChoreSettings;
  document.getElementById('new-reward-button').onclick = () => openRewardForm();

  document.getElementById('chore-filter-everyone')?.addEventListener('click', () => toggleChoreProfileFilter(null));
  if (rewardContent) rewardContent.onclick = async event => {
    const filterButton = event.target.closest('[data-chore-profile-filter]');
    if (filterButton) return toggleChoreProfileFilter(filterButton.dataset.choreProfileFilter);
    const rewardButton = event.target.closest('.profile-stars-redeem');
    if (!rewardButton) return;
    const reward = choreRewards.find(candidate => candidate.id === rewardButton.dataset.rewardId);
    const profile = choreProfiles.find(candidate => candidate.id === rewardButton.dataset.profileId);
    if (reward && profile) openRewardRedemption(reward, profile);
  };

  if (managerList) managerList.onclick = event => {
    const awardAction = event.target.closest('[data-award-action]');
    const editButton = event.target.closest('[data-edit-reward]');
    const deleteButton = event.target.closest('[data-delete-reward]');
    if (awardAction) {
      awardAction.disabled = true;
      fetch(`api/stars/${encodeURIComponent(awardAction.dataset.awardId)}/${awardAction.dataset.awardAction}`, { method: 'POST' })
        .then(response => {
          if (!response.ok) throw new Error('Unable to update pending award');
          return loadStarsAndRewards();
        })
        .then(() => renderRewardManager())
        .catch(error => { console.error(error); awardAction.disabled = false; });
      return;
    }
    if (editButton) openRewardForm(choreRewards.find(reward => reward.id === editButton.dataset.editReward));
    if (deleteButton) deleteReward(deleteButton.dataset.deleteReward);
  };

  if (rewardForm) rewardForm.onsubmit = async event => {
    event.preventDefault();
    const formData = Object.fromEntries(new FormData(rewardForm));
    const error = document.getElementById('reward-form-error');
    const rewardId = formData.id;
    const payload = { ...formData, starCost: Number(formData.starCost) };
    try {
      const response = await fetch(rewardId ? `api/rewards/${encodeURIComponent(rewardId)}` : 'api/rewards', {
        method: rewardId ? 'PUT' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload)
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.error || 'Unable to save reward');
      }
      document.getElementById('reward-form-modal').classList.remove('show');
      await loadStarsAndRewards();
      renderRewardManager();
    } catch (err) { if (error) error.textContent = err.message; }
  };

  if (adjustmentForm) adjustmentForm.onsubmit = async event => {
    event.preventDefault();
    const formData = Object.fromEntries(new FormData(adjustmentForm));
    const error = document.getElementById('star-adjust-error');
    try {
      const response = await fetch('api/stars/adjust', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...formData, delta: Number(formData.delta) })
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.error || 'Unable to adjust stars');
      }
      document.getElementById('star-adjust-modal').classList.remove('show');
      await loadStarsAndRewards();
    } catch (err) { if (error) error.textContent = err.message; }
  };

  if (settingsForm) settingsForm.onsubmit = async event => {
    event.preventDefault();
    const error = document.getElementById('chore-settings-error');
    try {
      const response = await fetch('api/chore-settings', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          defaultStarValue: Number(document.getElementById('default-star-value').value),
          awardsRequireConfirmation: document.getElementById('awards-require-confirmation').checked
        })
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.error || 'Unable to save star settings');
      }
      document.getElementById('starValue').value = (await response.json()).defaultStarValue;
      document.getElementById('chore-settings-modal').classList.remove('show');
    } catch (err) { if (error) error.textContent = err.message; }
  };

  document.getElementById('confirm-reward-redeem').onclick = redeemPendingReward;
}

function renderRewardManager() {
  const list = document.getElementById('reward-manager-list');
  if (!list) return;
  const rewardsMarkup = choreRewards.length ? choreRewards.map(reward => `<div class="reward-manager-item">
    <i class="material-icons" aria-hidden="true">${escapeHtml(reward.icon || 'card_giftcard')}</i><div><strong>${escapeHtml(reward.name)}</strong><span>${reward.starCost} stars${reward.description ? ` · ${escapeHtml(reward.description)}` : ''}</span></div>
    <div><button type="button" class="btn btn-secondary" data-edit-reward="${escapeHtml(reward.id)}">Edit</button><button type="button" class="btn btn-danger" data-delete-reward="${escapeHtml(reward.id)}">Delete</button></div>
  </div>`).join('') : '<p class="stars-empty">No rewards yet.</p>';
  const pendingMarkup = pendingStarAwards.length ? `<section class="pending-awards" aria-label="Awards awaiting adult confirmation"><h3>Awaiting adult confirmation</h3>${pendingStarAwards.map(award => {
    const profile = choreProfiles.find(candidate => candidate.id === award.profileId);
    return `<div class="pending-award"><span>${escapeHtml(profile?.name || 'Unknown profile')} earned ${escapeHtml(award.delta)} stars</span><div><button type="button" class="btn btn-secondary" data-award-action="reject" data-award-id="${escapeHtml(award.id)}">Reject</button><button type="button" class="btn btn-primary" data-award-action="confirm" data-award-id="${escapeHtml(award.id)}">Confirm</button></div></div>`;
  }).join('')}</section>` : '';
  list.innerHTML = rewardsMarkup + pendingMarkup;
}

function openRewardForm(reward = null) {
  const form = document.getElementById('reward-form');
  if (!form) return;
  form.reset();
  document.getElementById('reward-form-error').textContent = '';
  document.getElementById('reward-form-title').textContent = reward ? 'Edit Reward' : 'New Reward';
  document.getElementById('reward-id').value = reward?.id || '';
  document.getElementById('reward-name').value = reward?.name || '';
  document.getElementById('reward-description').value = reward?.description || '';
  document.getElementById('reward-cost').value = reward?.starCost || '';
  document.getElementById('reward-icon').value = reward?.icon || 'card_giftcard';
  document.getElementById('reward-image-url').value = reward?.imageUrl || '';
  document.getElementById('reward-manager-modal').classList.remove('show');
  document.getElementById('reward-form-modal').classList.add('show');
}

async function deleteReward(rewardId) {
  try {
    const response = await fetch(`api/rewards/${encodeURIComponent(rewardId)}`, { method: 'DELETE' });
    if (!response.ok) throw new Error('Unable to delete reward');
    await loadStarsAndRewards();
    renderRewardManager();
  } catch (error) { console.error(error); }
}

function setupRoutineHandlers() {
  const frame = document.getElementById('chores-content');
  if (!frame || frame.dataset.routinesInitialized === 'true') return;
  frame.dataset.routinesInitialized = 'true';
  document.getElementById('manage-routines-button').onclick = () => openRoutineForm();
  document.getElementById('routine-form').onsubmit = submitRoutineForm;
  document.getElementById('routines-content').onclick = async event => {
    const toggle = event.target.closest('[data-routine-toggle]');
    const edit = event.target.closest('[data-edit-routine]');
    const remove = event.target.closest('[data-delete-routine]');
    if (edit) return openRoutineForm(edit._routine);
    if (remove) {
      try { await choreRequest(`api/routines/${encodeURIComponent(remove.dataset.deleteRoutine)}`, { method: 'DELETE' }); await loadRoutines(); } catch (error) { console.error(error); }
      return;
    }
    if (!toggle) return;
    toggle.disabled = true;
    try { await choreRequest(`api/routines/${encodeURIComponent(toggle.dataset.routineId)}/steps/${encodeURIComponent(toggle.dataset.routineToggle)}/toggle`, { method: 'POST', body: JSON.stringify({ profileId: toggle.dataset.profileId }) }); await loadRoutines(); } catch (error) { toggle.disabled = false; }
  };
}

async function loadRoutines() {
  const content = document.getElementById('routines-content');
  if (!content) return;
  try {
    const response = await fetch('api/routines/today');
    if (!response.ok) throw new Error('Unable to load routines');
    const data = await response.json();
    renderRoutines(data.routines || []);
  } catch (error) { content.innerHTML = `<p class="stars-empty">${escapeHtml(error.message)}</p>`; }
}

function renderRoutines(routines) {
  const content = document.getElementById('routines-content');
  if (!content) return;
  const progress = routines.reduce((total, routine) => {
    const stepCount = (routine.steps || []).length;
    const profiles = routine.profiles || [];
    total.total += stepCount * profiles.length;
    total.done += profiles.reduce((count, profile) => count + (profile.completedStepIds || []).length, 0);
    return total;
  }, { done: 0, total: 0 });
  content.innerHTML = `<div class="routines-glance"><i class="material-icons" aria-hidden="true">routine</i><span>Today’s routines</span><strong>${progress.total ? `${progress.done}/${progress.total}` : 'None due'}</strong></div>`;
}

function openRoutineForm(routine = null) {
  const form = document.getElementById('routine-form');
  if (!form) return;
  form.reset(); document.getElementById('routine-form-error').textContent = '';
  document.getElementById('routine-form-title').textContent = routine ? 'Edit Routine' : 'New Routine';
  document.getElementById('routine-id').value = routine?.id || '';
  document.getElementById('routine-name').value = routine?.name || '';
  document.getElementById('routine-icon').value = routine?.icon || 'routine';
  document.getElementById('routine-time-band').value = routine?.schedule?.timeOfDay || 'morning';
  document.getElementById('routine-star-value').value = routine?.starValue || 1;
  document.getElementById('routine-steps').value = (routine?.steps || []).slice().sort((a, b) => a.position - b.position).map(step => step.text).join('\n');
  document.getElementById('routine-profile-options').innerHTML = choreProfiles.map(profile => `<label class="chore-profile-option" style="--profile-color:${escapeHtml(getValidCalendarColor(profile.color))}"><input type="checkbox" value="${escapeHtml(profile.id)}" ${(routine?.assignedProfileIds || []).includes(profile.id) ? 'checked' : ''}><span class="calendar-profile-initials">${escapeHtml(getProfileInitials(profile.name))}</span><span>${escapeHtml(profile.name || 'Unnamed')}</span></label>`).join('');
  document.querySelectorAll('#routine-days input').forEach(input => { input.checked = (routine?.schedule?.days || []).includes(Number(input.value)); });
  document.getElementById('routine-form-modal').classList.add('show');
}

async function submitRoutineForm(event) {
  event.preventDefault();
  const id = document.getElementById('routine-id').value;
  const payload = { name: document.getElementById('routine-name').value, icon: document.getElementById('routine-icon').value, assignedProfileIds: [...document.querySelectorAll('#routine-profile-options input:checked')].map(input => input.value), schedule: { days: [...document.querySelectorAll('#routine-days input:checked')].map(input => Number(input.value)), timeOfDay: document.getElementById('routine-time-band').value }, steps: document.getElementById('routine-steps').value.split('\n').map((text, position) => ({ text, position })).filter(step => step.text.trim()), starValue: Number(document.getElementById('routine-star-value').value), active: true };
  try { await choreRequest(id ? `api/routines/${encodeURIComponent(id)}` : 'api/routines', { method: id ? 'PUT' : 'POST', body: JSON.stringify(payload) }); document.getElementById('routine-form-modal').classList.remove('show'); await loadRoutines(); } catch (error) { document.getElementById('routine-form-error').textContent = error.message; }
}

function openStarAdjustment() {
  const select = document.getElementById('adjust-profile');
  if (!select) return;
  select.innerHTML = choreProfiles.map(profile => `<option value="${escapeHtml(profile.id)}">${escapeHtml(profile.name || 'Unnamed')}</option>`).join('');
  document.getElementById('star-adjust-error').textContent = '';
  document.getElementById('star-adjust-modal').classList.add('show');
}

async function openChoreSettings() {
  const error = document.getElementById('chore-settings-error');
  if (error) error.textContent = '';
  try {
    const response = await fetch('api/chore-settings');
    if (!response.ok) throw new Error('Unable to load star settings');
    const settings = await response.json();
    document.getElementById('default-star-value').value = settings.defaultStarValue;
    document.getElementById('awards-require-confirmation').checked = settings.awardsRequireConfirmation === true;
    document.getElementById('chore-settings-modal').classList.add('show');
  } catch (err) { if (error) error.textContent = err.message; }
}

async function loadChoreSettingsDefault() {
  try {
    const response = await fetch('api/chore-settings');
    if (!response.ok) return;
    const settings = await response.json();
    const starValue = document.getElementById('starValue');
    if (starValue) {
      const currentValue = starValue.value;
      starValue.defaultValue = settings.defaultStarValue;
      starValue.value = document.getElementById('add-chore-modal')?.classList.contains('show')
        ? currentValue : settings.defaultStarValue;
    }
  } catch (error) { console.error('Unable to load chore settings:', error); }
}

function openRewardRedemption(reward, profile) {
  pendingRewardRedemption = { reward, profile };
  document.getElementById('reward-redeem-message').textContent = `${profile.name} will spend ${reward.starCost} stars on ${reward.name}. This cannot be undone automatically.`;
  document.getElementById('reward-redeem-modal').classList.add('show');
}

async function redeemPendingReward() {
  if (!pendingRewardRedemption) return;
  const button = document.getElementById('confirm-reward-redeem');
  button.disabled = true;
  try {
    const response = await fetch(`api/rewards/${encodeURIComponent(pendingRewardRedemption.reward.id)}/redeem`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ profileId: pendingRewardRedemption.profile.id })
    });
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw new Error(data.error || 'Unable to redeem reward');
    }
    document.getElementById('reward-redeem-modal').classList.remove('show');
    pendingRewardRedemption = null;
    await loadStarsAndRewards();
  } catch (error) {
    document.getElementById('reward-redeem-message').textContent = error.message;
  } finally { button.disabled = false; }
}

function safeSchoolMenuImageUrl(value) {
  try {
    const url = new URL(String(value || ''));
    return url.protocol === 'https:' ? url.href : '';
  } catch (error) {
    return '';
  }
}

function formatSchoolMenuDate(date, includeToday = true) {
  const day = moment(date, 'YYYY-MM-DD', true);
  if (!day.isValid()) return 'School menu';
  if (includeToday && day.isSame(moment(), 'day')) return `Today · ${day.format('dddd, MMMM D')}`;
  return day.format('dddd, MMMM D');
}

function formatSchoolMenuFreshness(data) {
  if (data.stale) return 'Offline — showing saved menu';
  const fetched = moment(data.fetchedAt);
  return fetched.isValid() ? `Updated ${fetched.format('h:mm A')}` : 'Menu updated';
}

function summarizeSchoolMenuItems(items, limit) {
  const visible = items.slice(0, limit).map(item => escapeHtml(item.name)).join(', ');
  const remaining = Math.max(0, items.length - limit);
  return `${visible}${remaining ? ` <span class="school-menu-more">+${remaining} more</span>` : ''}`;
}

function renderSchoolMenuCard(menu, compact = false) {
  const sections = Array.isArray(menu.sections) ? menu.sections : [];
  const entree = sections.find(section => /entr[eé]e/i.test(section.title)) || sections[0];
  const otherSections = sections.filter(section => section !== entree);
  const entreeItems = entree && Array.isArray(entree.items) ? entree.items : [];
  const visibleEntrees = entreeItems.slice(0, compact ? 3 : 6);

  return `<article class="school-menu-card${compact ? ' is-compact' : ''}">
    <h3>${escapeHtml(menu.label)}</h3>
    ${entreeItems.length ? `<div class="school-menu-entrees">
      ${visibleEntrees.map((item, index) => {
        const imageUrl = !compact && index < 3 ? safeSchoolMenuImageUrl(item.imageUrl) : '';
        return `<div class="school-menu-entree">
          ${imageUrl ? `<img src="${escapeHtml(imageUrl)}" loading="lazy" alt="${escapeHtml(item.name)}">` : ''}
          <strong>${escapeHtml(item.name)}</strong>
        </div>`;
      }).join('')}
      ${entreeItems.length > visibleEntrees.length ? `<span class="school-menu-choice-count">+${entreeItems.length - visibleEntrees.length} more choices</span>` : ''}
    </div>` : '<p class="school-menu-empty">No items listed.</p>'}
    ${compact
      ? (otherSections.length ? `<p class="school-menu-compact-extras">Plus ${otherSections.slice(0, 2).map(section => escapeHtml(section.title)).join(', ')}${otherSections.length > 2 ? ` +${otherSections.length - 2} more sections` : ''}</p>` : '')
      : `<div class="school-menu-sides">${otherSections.map(section => `<p><strong>${escapeHtml(section.title)}</strong><span>${summarizeSchoolMenuItems(section.items || [], 2)}</span></p>`).join('')}</div>`}
  </article>`;
}

function renderSchoolMenuView(data, { compact = false } = {}) {
  const freshness = escapeHtml(formatSchoolMenuFreshness(data));
  if (!data.isSchoolDay) {
    const nextDate = data.nextSchoolDate;
    const nextLabel = nextDate ? moment(nextDate, 'YYYY-MM-DD', true).format('dddd') : '';
    return `<div class="school-menu-closed${compact ? ' is-compact' : ''}">
      <i class="material-icons" aria-hidden="true">event_busy</i>
      <div><strong>No school menu today${nextLabel ? ` — next menu is ${escapeHtml(nextLabel)}` : ''}</strong>
      <span>${freshness}</span></div>
      ${!compact && nextDate ? `<button type="button" class="btn btn-primary" data-school-menu-jump="${escapeHtml(nextDate)}">Show ${escapeHtml(nextLabel)}</button>` : ''}
    </div>`;
  }

  return `<div class="school-menu-grid${compact ? ' is-compact' : ''}">
    ${(data.menus || []).map(menu => renderSchoolMenuCard(menu, compact)).join('')}
  </div>
  ${compact ? '' : `<p class="school-menu-freshness${data.stale ? ' is-stale' : ''}">${freshness}</p>`}`;
}

function attachSchoolMenuImageFallbacks(container) {
  container?.querySelectorAll('.school-menu-entree img').forEach(image => {
    image.addEventListener('error', () => image.remove(), { once: true });
  });
}

async function fetchSchoolMenu(date) {
  const response = await fetch(`api/school-menu?date=${encodeURIComponent(date)}`);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'The school menu could not be loaded.');
  return data;
}

async function loadSchoolMenuModal() {
  const body = document.getElementById('school-menu-modal-body');
  const label = document.getElementById('school-menu-date-label');
  if (!body || !label) return;
  label.textContent = formatSchoolMenuDate(schoolMenuDate);
  body.innerHTML = '<div class="school-menu-loading"><i class="material-icons spin" aria-hidden="true">refresh</i> Loading school menu…</div>';
  try {
    const data = await fetchSchoolMenu(schoolMenuDate);
    document.getElementById('school-menu-school-name').textContent = data.schoolName || '';
    body.innerHTML = renderSchoolMenuView(data);
    attachSchoolMenuImageFallbacks(body);
  } catch (error) {
    body.innerHTML = `<div class="school-menu-error"><i class="material-icons" aria-hidden="true">cloud_off</i><strong>Menu unavailable</strong><span>${escapeHtml(error.message)}</span><button type="button" class="btn btn-secondary" data-school-menu-retry>Try again</button></div>`;
  }
}

async function initializeSchoolMenuCalendar() {
  const button = document.getElementById('school-menu-button');
  const modal = document.getElementById('school-menu-modal');
  if (!button || !modal || button.dataset.initialized === 'true') return;
  button.dataset.initialized = 'true';
  try {
    const response = await fetch('api/school-menu/settings');
    const settings = await response.json();
    button.hidden = !response.ok || settings.enabled !== true;
  } catch (error) {
    button.hidden = true;
    return;
  }

  button.addEventListener('click', () => {
    schoolMenuDate = moment().format('YYYY-MM-DD');
    modal.classList.add('show');
    loadSchoolMenuModal();
  });
  modal.querySelector('.school-menu-date-controls')?.addEventListener('click', event => {
    const offset = Number(event.target.closest('[data-school-menu-day]')?.dataset.schoolMenuDay);
    if (!Number.isInteger(offset)) return;
    schoolMenuDate = moment(schoolMenuDate, 'YYYY-MM-DD', true).add(offset, 'day').format('YYYY-MM-DD');
    loadSchoolMenuModal();
  });
  modal.querySelector('.school-menu-modal-body')?.addEventListener('click', event => {
    const jump = event.target.closest('[data-school-menu-jump]')?.dataset.schoolMenuJump;
    if (jump) {
      schoolMenuDate = jump;
      loadSchoolMenuModal();
    } else if (event.target.closest('[data-school-menu-retry]')) {
      loadSchoolMenuModal();
    }
  });
}

async function initializeSchoolMenuMeals() {
  const section = document.getElementById('meals-school-menu');
  const body = document.getElementById('meals-school-menu-body');
  const status = document.getElementById('meals-school-menu-status');
  if (!section || !body || section.dataset.initialized === 'true') return;
  section.dataset.initialized = 'true';
  try {
    const settingsResponse = await fetch('api/school-menu/settings');
    const settings = await settingsResponse.json();
    if (!settingsResponse.ok || settings.enabled !== true) return;
    section.hidden = false;
    body.innerHTML = '<div class="school-menu-loading"><i class="material-icons spin" aria-hidden="true">refresh</i> Loading…</div>';
    const data = await fetchSchoolMenu(moment().format('YYYY-MM-DD'));
    status.textContent = `${data.schoolName} · ${formatSchoolMenuFreshness(data)}`;
    body.innerHTML = renderSchoolMenuView(data, { compact: true });
  } catch (error) {
    section.hidden = false;
    status.textContent = 'Menu unavailable';
    body.innerHTML = `<p class="school-menu-inline-error">${escapeHtml(error.message)}</p>`;
  }
}

function updateSchoolMenuSettingsPreview() {
  const preview = document.getElementById('school-menu-settings-preview');
  const school = schoolMenuSettingsSchools.find(item => item.slug === schoolMenuSelectedSlug);
  const labels = [...document.querySelectorAll('#school-menu-types input[type="checkbox"]:checked')]
    .map(input => input.closest('.school-menu-type')?.querySelector('input[type="text"]')?.value.trim() || input.dataset.menuName)
    .filter(Boolean);
  if (preview) preview.textContent = school
    ? `${school.name} · ${labels.length ? labels.join(' and ') : 'Choose at least one menu'}`
    : 'Choose a school to preview this setup.';
}

function renderSchoolMenuTypes(school, selectedMenus = []) {
  const container = document.getElementById('school-menu-types');
  if (!container) return;
  const selected = new Map(selectedMenus.map(menu => [menu.slug, menu.label]));
  const types = school && Array.isArray(school.active_menu_types) ? school.active_menu_types : [];
  container.innerHTML = types.length ? types.map(menu => {
    const checked = selected.has(menu.slug);
    return `<label class="school-menu-type">
      <input type="checkbox" value="${escapeHtml(menu.slug)}" data-menu-name="${escapeHtml(menu.name)}"${checked ? ' checked' : ''}>
      <span>${escapeHtml(menu.name)}</span>
      <input type="text" maxlength="80" value="${escapeHtml(selected.get(menu.slug) || '')}" placeholder="Custom label (optional)" aria-label="Custom label for ${escapeHtml(menu.name)}">
    </label>`;
  }).join('') : '<span class="setting-description">This school has no active menus listed.</span>';
  container.querySelectorAll('input').forEach(input => input.addEventListener('input', updateSchoolMenuSettingsPreview));
  updateSchoolMenuSettingsPreview();
}

function renderSchoolMenuSchoolOptions(filter = '', { scrollSelected = false } = {}) {
  const list = document.getElementById('school-menu-school');
  if (!list) return;
  const query = filter.trim().toLocaleLowerCase('en-US');
  const visible = schoolMenuSettingsSchools.filter(school => !query || school.name.toLocaleLowerCase('en-US').includes(query));
  list.innerHTML = visible.length
    ? visible.map(school => `<button type="button" class="school-menu-school-option" data-school-menu-school="${escapeHtml(school.slug)}" aria-pressed="${school.slug === schoolMenuSelectedSlug}">${escapeHtml(school.name)}</button>`).join('')
    : '<p class="school-menu-school-empty">No matching schools.</p>';

  if (scrollSelected) {
    const selected = list.querySelector('[aria-pressed="true"]');
    if (selected) centerSchoolMenuSelectionWhenLaidOut(list, selected);
  }
}

function centerSchoolMenuSelectionWhenLaidOut(list, selected) {
  schoolMenuScrollObserver?.disconnect();
  schoolMenuScrollObserver = null;
  const center = () => {
    if (!list.isConnected || !selected.isConnected || list.clientHeight <= 0 || selected.offsetHeight <= 0) return false;
    list.scrollTop = Math.max(0, selected.offsetTop - ((list.clientHeight - selected.offsetHeight) / 2));
    return true;
  };
  window.requestAnimationFrame(() => {
    if (center() || typeof ResizeObserver !== 'function') return;
    schoolMenuScrollObserver = new ResizeObserver(() => {
      if (!center()) return;
      schoolMenuScrollObserver?.disconnect();
      schoolMenuScrollObserver = null;
    });
    schoolMenuScrollObserver.observe(list);
  });
}

async function loadSchoolMenuSchools() {
  const district = document.getElementById('school-menu-district')?.value.trim().toLowerCase();
  const status = document.getElementById('school-menu-settings-status');
  const button = document.getElementById('school-menu-load-schools');
  if (!/^[a-z0-9-]+$/.test(district || '')) {
    if (status) status.textContent = 'Use only lowercase letters, numbers, and hyphens for the district.';
    return;
  }
  if (button) button.disabled = true;
  if (status) status.textContent = 'Loading schools…';
  try {
    const response = await fetch(`api/school-menu/schools?district=${encodeURIComponent(district)}`);
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'Schools could not be loaded.');
    schoolMenuSettingsSchools = Array.isArray(data) ? data.sort((a, b) => a.name.localeCompare(b.name)) : [];
    if (!schoolMenuSettingsSchools.some(school => school.slug === schoolMenuSelectedSlug)) {
      schoolMenuSelectedSlug = schoolMenuSettingsSchools[0]?.slug || '';
    }
    const search = document.getElementById('school-menu-school-search');
    if (search) search.value = '';
    renderSchoolMenuSchoolOptions('', { scrollSelected: true });
    const school = schoolMenuSettingsSchools.find(item => item.slug === schoolMenuSelectedSlug);
    renderSchoolMenuTypes(school, schoolMenuSettingsSnapshot?.menus || []);
    if (status) status.textContent = `${schoolMenuSettingsSchools.length} schools found.`;
  } catch (error) {
    if (status) status.textContent = error.message;
  } finally {
    if (button) button.disabled = false;
  }
}

async function initializeSchoolMenuSettings() {
  const form = document.getElementById('school-menu-settings-form');
  if (!form || form.dataset.initialized === 'true') return;
  form.dataset.initialized = 'true';
  const status = document.getElementById('school-menu-settings-status');
  try {
    const response = await fetch('api/school-menu/settings');
    const settings = await response.json();
    if (!response.ok) throw new Error(settings.error || 'School menu settings could not be loaded.');
    schoolMenuSettingsSnapshot = settings;
    schoolMenuSelectedSlug = settings.schoolSlug;
    document.getElementById('school-menu-enabled').checked = settings.enabled;
    document.getElementById('school-menu-district').value = settings.district;
    await loadSchoolMenuSchools();
  } catch (error) {
    if (status) status.textContent = error.message;
  }

  document.getElementById('school-menu-load-schools')?.addEventListener('click', loadSchoolMenuSchools);
  document.getElementById('school-menu-school-search')?.addEventListener('input', event => renderSchoolMenuSchoolOptions(event.target.value));
  document.getElementById('school-menu-school')?.addEventListener('click', event => {
    const option = event.target.closest('[data-school-menu-school]');
    if (!option) return;
    schoolMenuSelectedSlug = option.dataset.schoolMenuSchool;
    option.parentElement.querySelectorAll('[data-school-menu-school]').forEach(button => {
      button.setAttribute('aria-pressed', String(button === option));
    });
    const school = schoolMenuSettingsSchools.find(item => item.slug === schoolMenuSelectedSlug);
    renderSchoolMenuTypes(school, schoolMenuSettingsSnapshot?.schoolSlug === schoolMenuSelectedSlug ? schoolMenuSettingsSnapshot.menus : []);
  });

  form.addEventListener('submit', async event => {
    event.preventDefault();
    const submit = form.querySelector('[type="submit"]');
    const school = schoolMenuSettingsSchools.find(item => item.slug === schoolMenuSelectedSlug);
    const menus = [...document.querySelectorAll('#school-menu-types input[type="checkbox"]:checked')].map(input => ({
      slug: input.value,
      label: input.closest('.school-menu-type')?.querySelector('input[type="text"]')?.value.trim() || input.dataset.menuName
    }));
    if (!school || !menus.length) {
      if (status) status.textContent = 'Choose a school and at least one menu type.';
      return;
    }
    if (submit) submit.disabled = true;
    if (status) status.textContent = 'Saving…';
    try {
      const response = await fetch('api/school-menu/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          enabled: document.getElementById('school-menu-enabled').checked,
          district: document.getElementById('school-menu-district').value.trim().toLowerCase(),
          schoolSlug: school.slug,
          schoolName: school.name,
          menus
        })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Settings could not be saved.');
      schoolMenuSettingsSnapshot = data;
      if (status) status.textContent = 'School menu settings saved.';
      const calendarButton = document.getElementById('school-menu-button');
      if (calendarButton) calendarButton.hidden = !data.enabled;
      const mealsSection = document.getElementById('meals-school-menu');
      if (mealsSection) {
        mealsSection.hidden = !data.enabled;
        mealsSection.dataset.initialized = '';
        if (data.enabled) initializeSchoolMenuMeals();
      }
    } catch (error) {
      if (status) status.textContent = error.message;
    } finally {
      if (submit) submit.disabled = false;
    }
  });
}

async function fetchAndDisplayMeals() {
  const mealWeekView = document.getElementById('meal-week-view');
  if (!mealWeekView) return;
  const start = displayedMealWeek.clone().format('YYYY-MM-DD');
  const end = displayedMealWeek.clone().add(6, 'days').format('YYYY-MM-DD');
  mealWeekView.innerHTML = '<div class="loading-indicator"><i class="material-icons spin" aria-hidden="true">refresh</i> Loading meal plan...</div>';

  try {
    const [mealResponse, usersResponse] = await Promise.all([
      fetch(`api/meals?start=${start}&end=${end}`),
      fetch('api/users').catch(() => null)
    ]);
    if (!mealResponse.ok) throw new Error('Unable to load the meal plan');
    const mealData = await mealResponse.json();
    const meals = Array.isArray(mealData.meals) ? mealData.meals : [];
    persistedMealTypes = Array.isArray(mealData.mealTypes) && mealData.mealTypes.length
      ? mealData.mealTypes
      : ['Breakfast', 'Lunch', 'Dinner'];
    populateMealTypeSelect(document.getElementById('mealType')?.value || persistedMealTypes[0]);
    const users = usersResponse?.ok ? await usersResponse.json() : [];
    const days = Array.from({ length: 7 }, (_, index) => displayedMealWeek.clone().add(index, 'days'));
    const mealsBySlot = new Map(meals.map(meal => [`${meal.date}|${meal.mealType}`, meal]));
    const usersByName = new Map((Array.isArray(users) ? users : []).map(user => [user.name, user]));

    let weekHTML = `
      <div class="meal-week-header">
        <h2>Week of ${escapeHtml(displayedMealWeek.format('MMMM D, YYYY'))}</h2>
        ${meals.length === 0 ? '<p class="meal-empty-state">No meals planned this week yet. Tap any meal period to add one.</p>' : ''}
      </div>
      <div class="meal-day-grid">`;

    days.forEach(day => {
      const date = day.format('YYYY-MM-DD');
      weekHTML += `
        <article class="meal-day-card${day.isSame(moment(), 'day') ? ' is-today' : ''}">
          <header class="meal-day-heading">
            <span class="meal-day-name">${escapeHtml(day.format('dddd'))}</span>
            <span class="meal-day-date">${escapeHtml(day.format('MMM D'))}</span>
          </header>
          <div class="meal-day-periods">
            ${persistedMealTypes.map(mealType => {
              const meal = mealsBySlot.get(`${date}|${mealType}`);
              if (meal) {
                const cook = usersByName.get(meal.cook);
                const cookColor = getValidCalendarColor(cook?.color, getNeutralCalendarColor());
                const cookMarkup = meal.cook
                  ? `<span class="meal-cook"><span class="meal-cook-dot" style="background-color: ${cookColor}"></span>${escapeHtml(meal.cook)}</span>`
                  : '';
                return `<div class="meal-period"><span class="meal-period-label">${escapeHtml(mealType)}</span>
                  <button type="button" class="meal-slot has-meal" data-meal-id="${escapeHtml(meal.id)}" aria-label="Edit ${escapeHtml(meal.description || mealType)}">
                    <span class="meal-description">${escapeHtml(meal.description || 'Meal planned')}</span>${cookMarkup}
                  </button></div>`;
              }
              return `<div class="meal-period"><span class="meal-period-label">${escapeHtml(mealType)}</span>
                <button type="button" class="meal-slot meal-empty" data-date="${date}" data-meal-type="${escapeHtml(mealType)}" aria-label="Add ${escapeHtml(mealType.toLowerCase())} for ${escapeHtml(day.format('dddd'))}">
                  <i class="material-icons" aria-hidden="true">add</i><span>Add meal</span>
                </button></div>`;
            }).join('')}
          </div>
        </article>`;
    });
    mealWeekView.innerHTML = `${weekHTML}</div>`;
    mealWeekView.onclick = event => {
      const mealSlot = event.target.closest('.meal-slot');
      if (!mealSlot) return;
      if (mealSlot.classList.contains('meal-empty')) {
        openMealForm({ date: mealSlot.dataset.date, mealType: mealSlot.dataset.mealType });
      } else if (mealSlot.classList.contains('has-meal')) {
        const meal = meals.find(item => item.id === mealSlot.dataset.mealId);
        if (meal) openMealForm({ meal });
      }
    };
  } catch (error) {
    console.error('[ERROR] Failed to load meals:', error);
    mealWeekView.innerHTML = `<div class="error-message">${escapeHtml(error.message)} <button type="button" class="btn btn-secondary" id="retry-meals">Try again</button></div>`;
    document.getElementById('retry-meals')?.addEventListener('click', fetchAndDisplayMeals, { once: true });
  }
}

function populateMealTypeSelect(selectedType) {
  const mealTypeSelect = document.getElementById('mealType');
  if (!mealTypeSelect) return;
  mealTypeSelect.innerHTML = persistedMealTypes.map(type =>
    `<option value="${escapeHtml(type)}"${type === selectedType ? ' selected' : ''}>${escapeHtml(type)}</option>`
  ).join('');
}

function openRecipeBook() {
  recipePickerActive = false;
  const modal = document.getElementById('recipe-book-modal');
  if (!modal) return;
  modal.classList.add('show');
  loadRecipes();
}

function openMealForm({ date, mealType, meal, recipe } = {}) {
  const modal = document.getElementById('add-meal-modal');
  const form = document.getElementById('add-meal-form');
  if (!modal || !form) return;
  const recipeToUse = recipe || (meal?.recipeId ? recipeBookRecipes.find(item => item.id === meal.recipeId) : null);
  form.reset();
  populateMealTypeSelect(meal?.mealType || mealType || persistedMealTypes[0]);
  document.getElementById('mealId').value = meal?.id || '';
  document.getElementById('mealDate').value = meal?.date || date || displayedMealWeek.format('YYYY-MM-DD');
  document.getElementById('mealDescription').value = meal?.description || recipeToUse?.name || '';
  document.getElementById('mealCook').value = meal?.cook || '';
  document.getElementById('recipeId').value = meal?.recipeId || recipeToUse?.id || '';
  const title = modal.querySelector('.modal-header h3');
  const submitButton = form.querySelector('[type="submit"]');
  const deleteButton = document.getElementById('delete-meal-button');
  const formError = document.getElementById('meal-form-error');
  if (title) title.textContent = meal ? 'Edit Meal' : 'Add New Meal';
  if (submitButton) submitButton.innerHTML = meal
    ? '<i class="material-icons" aria-hidden="true">save</i> Save Meal'
    : '<i class="material-icons" aria-hidden="true">add_circle</i> Add Meal';
  if (formError) formError.textContent = '';
  if (deleteButton) {
    deleteButton.hidden = !meal;
    deleteButton.onclick = async () => {
      if (!meal || !(await requestAppConfirmation('Remove meal?', `Remove ${meal.description || 'this meal'}?`, 'Remove'))) return;
      deleteButton.disabled = true;
      try {
        const response = await fetch(`api/meals/${encodeURIComponent(meal.id)}`, { method: 'DELETE' });
        if (!response.ok) throw new Error('Unable to remove this meal');
        modal.classList.remove('show');
        await fetchAndDisplayMeals();
      } catch (error) {
        if (formError) formError.textContent = error.message;
      } finally {
        deleteButton.disabled = false;
      }
    };
  }
  modal.classList.add('show');
}

async function loadRecipes() {
  const recipeList = document.querySelector('#recipe-book-modal .recipe-list');
  if (!recipeList) return;
  recipeList.innerHTML = '<div class="recipe-list-placeholder"><i class="material-icons spin" aria-hidden="true">refresh</i> Loading recipes...</div>';
  try {
    const response = await fetch('api/recipes');
    if (!response.ok) throw new Error('Unable to load recipes');
    recipeBookRecipes = await response.json();
    if (!Array.isArray(recipeBookRecipes) || recipeBookRecipes.length === 0) {
      recipeBookRecipes = [];
      recipeList.innerHTML = '<div class="recipe-list-placeholder">No recipes yet — add your first.</div>';
      showRecipePlaceholder('Add a recipe to start your Recipe Book');
      return;
    }
    recipeList.innerHTML = recipeBookRecipes.map(recipe => `
      <button type="button" class="recipe-list-item${recipe.id === selectedRecipeId ? ' is-selected' : ''}" data-recipe-id="${escapeHtml(recipe.id)}">
        <span class="recipe-list-item-name">${escapeHtml(recipe.name)}</span>
        ${recipe.description ? `<span class="recipe-list-item-description">${escapeHtml(recipe.description)}</span>` : ''}
      </button>`).join('');
    recipeList.onclick = event => {
      const item = event.target.closest('.recipe-list-item');
      if (!item) return;
      const recipe = recipeBookRecipes.find(candidate => candidate.id === item.dataset.recipeId);
      if (!recipe) return;
      if (recipePickerActive) {
        const description = document.getElementById('mealDescription');
        const recipeId = document.getElementById('recipeId');
        if (description) description.value = recipe.name;
        if (recipeId) recipeId.value = recipe.id;
        recipePickerActive = false;
        document.getElementById('recipe-book-modal')?.classList.remove('show');
        return;
      }
      showRecipeDetail(recipe);
    };
    const selected = recipeBookRecipes.find(recipe => recipe.id === selectedRecipeId);
    if (selected) showRecipeDetail(selected);
    else showRecipePlaceholder('Select a recipe to view details');
  } catch (error) {
    console.error('[ERROR] Failed to load recipes:', error);
    recipeList.innerHTML = `<div class="recipe-list-placeholder recipe-load-error">${escapeHtml(error.message)} <button type="button" class="btn btn-secondary" id="retry-recipes">Try again</button></div>`;
    document.getElementById('retry-recipes')?.addEventListener('click', loadRecipes, { once: true });
    showRecipePlaceholder('Recipes are unavailable right now');
  }
}

function showRecipePlaceholder(message) {
  const placeholder = document.querySelector('#recipe-book-modal .recipe-detail-placeholder');
  const content = document.querySelector('#recipe-book-modal .recipe-detail-content');
  if (placeholder) {
    const messageElement = placeholder.querySelector('p');
    if (messageElement) messageElement.textContent = message;
    placeholder.style.display = '';
  }
  if (content) content.style.display = 'none';
}

function showRecipeDetail(recipe) {
  selectedRecipeId = recipe.id;
  const placeholder = document.querySelector('#recipe-book-modal .recipe-detail-placeholder');
  const content = document.querySelector('#recipe-book-modal .recipe-detail-content');
  if (placeholder) placeholder.style.display = 'none';
  if (!content) return;
  content.style.display = '';
  document.getElementById('recipe-name').textContent = recipe.name || '';
  document.getElementById('recipe-description').textContent = recipe.description || '';
  document.getElementById('recipe-ingredients-list').innerHTML = (recipe.ingredients || []).length
    ? recipe.ingredients.map(ingredient => `<li>${escapeHtml(ingredient.quantity ? `${ingredient.quantity} ` : '')}${escapeHtml(ingredient.name)}</li>`).join('')
    : '<li>No ingredients added yet.</li>';
  document.getElementById('recipe-instructions-text').innerHTML = recipe.instructions
    ? escapeHtml(recipe.instructions).replace(/\n/g, '<br>')
    : 'No instructions added yet.';
  document.getElementById('recipe-cooking-time').innerHTML = `<i class="material-icons" aria-hidden="true">schedule</i> Prep Time: ${escapeHtml(recipe.prepTime || 'Not specified')}`;
  const imageContainer = document.querySelector('#recipe-book-modal .recipe-image-container');
  const image = document.getElementById('recipe-image');
  if (imageContainer && image) {
    imageContainer.hidden = !recipe.imageUrl;
    if (recipe.imageUrl) {
      image.src = recipe.imageUrl;
      image.alt = recipe.name ? `${recipe.name} recipe` : 'Recipe image';
    } else {
      image.removeAttribute('src');
    }
  }
  document.getElementById('edit-recipe-button').onclick = () => openRecipeForm(recipe);
  document.getElementById('delete-recipe-button').onclick = () => deleteRecipe(recipe);
  document.getElementById('add-recipe-to-grocery').onclick = () => addRecipeIngredientsToGrocery(recipe);
  populateRecipeGroceryLists();
  document.querySelectorAll('#recipe-book-modal .recipe-list-item').forEach(item => {
    item.classList.toggle('is-selected', item.dataset.recipeId === recipe.id);
  });
}

async function populateRecipeGroceryLists() {
  const select = document.getElementById('recipe-grocery-list-select');
  if (!select) return;
  try {
    const lists = await listRequest('api/lists');
    const groceryLists = lists.filter(list => list.type === 'grocery');
    if (!groceryLists.length) {
      select.innerHTML = '<option value="">No grocery list</option>';
      select.disabled = true;
      return;
    }
    select.disabled = false;
    select.innerHTML = groceryLists.map(list => `<option value="${escapeHtml(list.id)}">${escapeHtml(list.name)}</option>`).join('');
    // One grocery list needs no decision; multiple lists remain visibly selectable.
    select.hidden = groceryLists.length === 1;
  } catch (error) {
    select.innerHTML = '<option value="">Lists unavailable</option>';
    select.disabled = true;
  }
}

async function addRecipeIngredientsToGrocery(recipe) {
  const status = document.getElementById('recipe-grocery-status');
  const select = document.getElementById('recipe-grocery-list-select');
  const button = document.getElementById('add-recipe-to-grocery');
  if (!recipe?.ingredients?.length) {
    if (status) status.textContent = 'This recipe has no ingredients to add.';
    return;
  }
  button.disabled = true;
  if (status) status.textContent = 'Adding ingredients…';
  try {
    const lists = await listRequest('api/lists');
    const groceryLists = lists.filter(list => list.type === 'grocery');
    const list = groceryLists.find(candidate => candidate.id === select?.value) || groceryLists[0];
    if (!list) throw new Error('No grocery list is available');
    const existingNames = new Set((list.items || []).map(item => String(item.text || '').trim().toLowerCase()));
    const newIngredients = recipe.ingredients.filter(ingredient => ingredient?.name && !existingNames.has(ingredient.name.trim().toLowerCase()));
    await Promise.all(newIngredients.map(ingredient => listRequest(`api/lists/${encodeURIComponent(list.id)}/items`, {
      method: 'POST',
      body: JSON.stringify({ text: ingredient.name, quantity: ingredient.quantity || '' })
    })));
    const skipped = recipe.ingredients.length - newIngredients.length;
    if (status) status.textContent = `Added ${newIngredients.length} ingredient${newIngredients.length === 1 ? '' : 's'} to ${list.name}.${skipped ? ` ${skipped} already on the list were left unchanged.` : ''}`;
  } catch (error) {
    if (status) status.textContent = `Could not add ingredients: ${error.message}. Nothing was hidden.`;
  } finally {
    button.disabled = false;
  }
}

function openRecipeForm(recipe) {
  const modal = document.getElementById('recipe-form-modal');
  const form = document.getElementById('recipe-form');
  if (!modal || !form) return;
  form.reset();
  document.getElementById('recipeFormId').value = recipe?.id || '';
  document.getElementById('recipeFormName').value = recipe?.name || '';
  document.getElementById('recipeFormDescription').value = recipe?.description || '';
  document.getElementById('recipeFormIngredients').value = (recipe?.ingredients || [])
    .map(item => `${item.quantity || ''}${item.quantity ? ' | ' : ''}${item.name || ''}`).join('\n');
  document.getElementById('recipeFormInstructions').value = recipe?.instructions || '';
  document.getElementById('recipeFormPrepTime').value = recipe?.prepTime || '';
  document.getElementById('recipeFormImageUrl').value = recipe?.imageUrl || '';
  document.getElementById('recipe-form-error').textContent = '';
  modal.querySelector('.modal-header h3').textContent = recipe ? 'Edit Recipe' : 'New Recipe';
  modal.classList.add('show');
}

async function submitRecipeForm(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const recipeId = document.getElementById('recipeFormId').value;
  const ingredients = document.getElementById('recipeFormIngredients').value.split('\n')
    .map(line => line.trim()).filter(Boolean).map(line => {
      const [quantity, ...nameParts] = line.split('|');
      return nameParts.length ? { quantity: quantity.trim(), name: nameParts.join('|').trim() } : { name: quantity, quantity: '' };
    });
  const payload = {
    name: document.getElementById('recipeFormName').value,
    description: document.getElementById('recipeFormDescription').value,
    ingredients,
    instructions: document.getElementById('recipeFormInstructions').value,
    prepTime: document.getElementById('recipeFormPrepTime').value,
    imageUrl: document.getElementById('recipeFormImageUrl').value
  };
  const errorElement = document.getElementById('recipe-form-error');
  const submitButton = form.querySelector('[type="submit"]');
  if (submitButton) submitButton.disabled = true;
  try {
    const response = await fetch(recipeId ? `api/recipes/${encodeURIComponent(recipeId)}` : 'api/recipes', {
      method: recipeId ? 'PUT' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const savedRecipe = await response.json();
    if (!response.ok) throw new Error(savedRecipe.error || 'Unable to save this recipe');
    selectedRecipeId = savedRecipe.id;
    document.getElementById('recipe-form-modal').classList.remove('show');
    await loadRecipes();
  } catch (error) {
    errorElement.textContent = error.message;
  } finally {
    if (submitButton) submitButton.disabled = false;
  }
}

async function deleteRecipe(recipe) {
  if (!(await requestAppConfirmation('Delete recipe?', `Delete ${recipe.name}?`, 'Delete'))) return;
  try {
    const response = await fetch(`api/recipes/${encodeURIComponent(recipe.id)}`, { method: 'DELETE' });
    if (!response.ok) throw new Error('Unable to delete this recipe');
    selectedRecipeId = null;
    await loadRecipes();
  } catch (error) {
    const detail = document.querySelector('#recipe-book-modal .recipe-detail');
    if (detail) detail.insertAdjacentHTML('afterbegin', `<div class="recipe-load-error">${escapeHtml(error.message)}</div>`);
  }
}

function escapeHtml(value) {
  const div = document.createElement('div');
  div.textContent = String(value ?? '');
  return div.innerHTML;
}

async function loadCurrentHAUser() {
  console.log('[INFO] Loading current Home Assistant user');

  const currentUserSpan = document.getElementById('current-ha-user');
  if (currentUserSpan) {
    try {
      // Try to get current HA user info
      const response = await fetch('api/ha-proxy?endpoint=/api/config');
      if (response.ok) {
        const data = await response.json();
        if (data.success && data.data) {
          const haConfig = data.data;
          currentUserSpan.textContent = `Connected to: ${haConfig.location_name || 'Home Assistant'}`;
          currentUserSpan.style.color = '#4caf50';
        } else {
          currentUserSpan.textContent = 'Unable to connect to Home Assistant';
          currentUserSpan.style.color = '#f44336';
        }
      } else {
        currentUserSpan.textContent = 'Home Assistant connection error';
        currentUserSpan.style.color = '#f44336';
      }
    } catch (error) {
      console.error('[ERROR] Failed to load HA user info:', error);
      currentUserSpan.textContent = 'Error loading user info';
      currentUserSpan.style.color = '#f44336';
    }
  }
}

function getForecastDateKey(value) {
  if (typeof value === 'string') {
    const datePrefix = value.match(/^\d{4}-\d{2}-\d{2}/);
    if (datePrefix) return datePrefix[0];
  }
  return moment(value).format('YYYY-MM-DD');
}

function getForecastForDate(date) {
  const dateKey = getForecastDateKey(date);
  return weatherForecastData.find(entry => getForecastDateKey(entry.datetime) === dateKey) || null;
}

function renderDailyWeatherButton(container, date, inHeader) {
  if (!container) return;
  container.querySelector('.day-weather-button')?.remove();

  const forecast = getForecastForDate(date);
  if (!forecast) return;

  container.classList.add('day-weather-host');
  const button = document.createElement('button');
  button.type = 'button';
  button.className = `day-weather-button${inHeader ? ' day-weather-button-header' : ''}`;
  button.dataset.forecastDate = getForecastDateKey(date);
  button.setAttribute('aria-expanded', 'false');
  button.setAttribute('aria-label', `Weather for ${moment(date).format('dddd, MMMM D')}: ${formatWeatherCondition(forecast.condition)}. Tap for details.`);

  const icon = document.createElement('i');
  icon.className = 'material-icons';
  icon.setAttribute('aria-hidden', 'true');
  icon.textContent = getWeatherMaterialIcon(forecast.condition);
  button.appendChild(icon);
  button.addEventListener('click', event => {
    event.preventDefault();
    event.stopPropagation();
    toggleDailyWeatherPopover(button, forecast, date);
  });
  container.appendChild(button);
}

function refreshDailyWeatherIcons() {
  const calendarEl = document.getElementById('calendar');
  if (!calendarEl) return;

  calendarEl.querySelectorAll('.day-weather-button').forEach(button => button.remove());
  if (!weatherForecastData.length || !calendar) return;

  const selector = calendar.view.type === 'dayGridMonth'
    ? '.fc-daygrid-day[data-date]'
    : '.fc-col-header-cell[data-date]';

  calendarEl.querySelectorAll(selector).forEach(cell => {
    renderDailyWeatherButton(cell, cell.dataset.date, calendar.view.type !== 'dayGridMonth');
  });
}

function formatWeatherCondition(condition) {
  return String(condition || 'Unknown')
    .replace(/-/g, ' ')
    .replace(/\b\w/g, character => character.toUpperCase());
}

function formatForecastTemperature(value) {
  if (value === null || value === undefined || Number.isNaN(Number(value))) return '—';
  return `${Math.round(Number(value))}${weatherTemperatureUnit}`;
}

function closeDailyWeatherPopover() {
  if (!activeWeatherPopover) return;
  const trigger = document.querySelector(`[data-forecast-date="${activeWeatherPopover.dataset.forecastDate}"][aria-expanded="true"]`);
  if (trigger) trigger.setAttribute('aria-expanded', 'false');
  activeWeatherPopover.remove();
  activeWeatherPopover = null;
}

function toggleDailyWeatherPopover(button, forecast, date) {
  const dateKey = getForecastDateKey(date);
  if (activeWeatherPopover?.dataset.forecastDate === dateKey) {
    closeDailyWeatherPopover();
    return;
  }

  closeDailyWeatherPopover();
  button.setAttribute('aria-expanded', 'true');

  const panel = document.createElement('section');
  panel.className = 'day-weather-popover';
  panel.dataset.forecastDate = dateKey;
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', `Weather details for ${moment(date).format('dddd, MMMM D')}`);

  const heading = document.createElement('div');
  heading.className = 'day-weather-popover-heading';

  const title = document.createElement('strong');
  title.textContent = moment(date).format('dddd, MMM D');

  const closeButton = document.createElement('button');
  closeButton.type = 'button';
  closeButton.className = 'day-weather-popover-close';
  closeButton.setAttribute('aria-label', 'Close weather details');
  closeButton.innerHTML = '<i class="material-icons" aria-hidden="true">close</i>';
  closeButton.addEventListener('click', closeDailyWeatherPopover);
  heading.append(title, closeButton);

  const condition = document.createElement('div');
  condition.className = 'day-weather-condition';
  condition.innerHTML = `<i class="material-icons" aria-hidden="true">${getWeatherMaterialIcon(forecast.condition)}</i>`;
  const conditionText = document.createElement('span');
  conditionText.textContent = formatWeatherCondition(forecast.condition);
  condition.appendChild(conditionText);

  const temperatures = document.createElement('div');
  temperatures.className = 'day-weather-temperatures';
  temperatures.textContent = `High ${formatForecastTemperature(forecast.temperature)} · Low ${formatForecastTemperature(forecast.templow)}`;

  const precipitation = document.createElement('div');
  precipitation.className = 'day-weather-precipitation';
  if (forecast.precipitationProbability !== null) {
    precipitation.textContent = `${Math.round(Number(forecast.precipitationProbability))}% chance of precipitation`;
  } else if (forecast.precipitation !== null) {
    const unit = weatherPrecipitationUnit ? ` ${weatherPrecipitationUnit}` : '';
    precipitation.textContent = `${forecast.precipitation}${unit} precipitation`;
  } else {
    precipitation.textContent = 'Precipitation unavailable';
  }

  panel.append(heading, condition, temperatures, precipitation);
  document.body.appendChild(panel);
  activeWeatherPopover = panel;

  const triggerRect = button.getBoundingClientRect();
  const panelRect = panel.getBoundingClientRect();
  const viewportPadding = 12;
  const left = Math.min(
    Math.max(viewportPadding, triggerRect.left),
    window.innerWidth - panelRect.width - viewportPadding
  );
  const fitsBelow = triggerRect.bottom + panelRect.height + viewportPadding <= window.innerHeight;
  const top = fitsBelow
    ? triggerRect.bottom + 6
    : Math.max(viewportPadding, triggerRect.top - panelRect.height - 6);
  panel.style.left = `${left}px`;
  panel.style.top = `${top}px`;
}


// ── USER MANAGEMENT (SETTINGS PAGE) ──────────────────────────────────────

async function populateUserDropdowns() {
  const calendarSelect = document.getElementById('new-user-calendar');
  const notifySelect = document.getElementById('new-user-notify');

  if (!calendarSelect || !notifySelect) return;

  try {
    // parallel fetch
    const [calResp, evResp, notifyResp] = await Promise.all([
      fetch('api/ha/calendars'),
      fetch('api/calendar'),
      fetch('api/ha/notify-services')
    ]);

    let eventCounts = {};
    if (evResp.ok) {
      const allEvents = await evResp.json();
      eventCounts = allEvents.reduce((acc, ev) => {
        if (ev.calendar_entity_id) {
          acc[ev.calendar_entity_id] = (acc[ev.calendar_entity_id] || 0) + 1;
        }
        return acc;
      }, {});
    }

    if (calResp.ok) {
      const calendars = await calResp.json();
      calendarSelect.innerHTML = calendars.map(c => {
        const count = eventCounts[c.entity_id] || 0;
        return `
          <label class="calendar-checkbox-option">
            <input type="checkbox" value="${c.entity_id}" class="cal-checkbox">
            <span class="calendar-checkbox-name">${c.name}</span>
            ${c.readOnly ? '<span class="calendar-read-only-badge">Read-only</span>' : ''}
            <span class="calendar-event-count">${count}</span>
          </label>
        `;
      }).join('') || '<div class="calendar-checkbox-empty">No calendars found</div>';
    }

    if (notifyResp.ok) {
      const services = await notifyResp.json();
      notifySelect.innerHTML = '<option value="">-- None --</option>' +
        services.map(s => `<option value="${s.service}">${s.name}</option>`).join('');
    }
  } catch (err) {
    console.error('Failed to populate dropdowns', err);
  }
}

async function populateEditDropdowns(currentCalendar, currentNotify) {
  const calendarSelect = document.getElementById('edit-user-calendar');
  const notifySelect = document.getElementById('edit-user-notify');

  if (!calendarSelect || !notifySelect) return;

  try {
    const [calResp, evResp, notifyResp] = await Promise.all([
      fetch('api/ha/calendars'),
      fetch('api/calendar'),
      fetch('api/ha/notify-services')
    ]);

    let eventCounts = {};
    if (evResp.ok) {
      const allEvents = await evResp.json();
      eventCounts = allEvents.reduce((acc, ev) => {
        if (ev.calendar_entity_id) {
          acc[ev.calendar_entity_id] = (acc[ev.calendar_entity_id] || 0) + 1;
        }
        return acc;
      }, {});
    }

    if (calResp.ok) {
      const calendars = await calResp.json();
      const currentCals = (currentCalendar || '').split(',');
      calendarSelect.innerHTML = calendars.map(c => {
        const count = eventCounts[c.entity_id] || 0;
        const isChecked = currentCals.includes(c.entity_id) ? 'checked' : '';
        return `
          <label class="calendar-checkbox-option">
            <input type="checkbox" value="${c.entity_id}" class="cal-checkbox" ${isChecked}>
            <span class="calendar-checkbox-name">${c.name}</span>
            ${c.readOnly ? '<span class="calendar-read-only-badge">Read-only</span>' : ''}
            <span class="calendar-event-count">${count}</span>
          </label>
        `;
      }).join('') || '<div class="calendar-checkbox-empty">No calendars found</div>';
    }

    if (notifyResp.ok) {
      const services = await notifyResp.json();
      notifySelect.innerHTML = '<option value="">-- None --</option>' +
        services.map(s =>
          `<option value="${s.service}" ${s.service === currentNotify ? 'selected' : ''}>${s.name}</option>`
        ).join('');
    }
  } catch (err) {
    console.error('Failed to populate edit dropdowns', err);
  }
}

function setSuggestedNewProfileColor(profiles) {
  const colorInput = document.getElementById('new-user-color');
  const colorButtons = [...document.querySelectorAll('#new-user-color-selector .color-option')];
  if (!colorInput || colorButtons.length === 0) return;

  const usedColors = new Set((profiles || []).map(profile => String(profile.color || '').toLowerCase()));
  const suggested = colorButtons.find(button => !usedColors.has(String(button.dataset.color).toLowerCase()));
  colorInput.value = suggested ? suggested.dataset.color : '';
  colorInput.dataset.defaultColor = 'true';
  colorButtons.forEach(button => {
    const isActive = button === suggested;
    button.classList.toggle('active', isActive);
    button.setAttribute('aria-pressed', String(isActive));
  });
}

async function fetchUsers() {
  const listContainer = document.getElementById('user-list');
  if (!listContainer) return;

  try {
    const resp = await fetch('api/users');
    if (!resp.ok) throw new Error('Failed to fetch users');
    const users = await resp.json();
    settingsProfileCache = Array.isArray(users) ? users : [];

    if (users.length === 0) {
      listContainer.innerHTML = '<div class="no-users">No profiles yet.</div>';
      return;
    }

    listContainer.innerHTML = '';
    users.forEach(user => {
      const calendarIds = Array.isArray(user.calendar_entity_id)
        ? user.calendar_entity_id
        : (user.calendar_entity_id ? [user.calendar_entity_id] : []);
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'user-item';
      row.style.setProperty('--profile-color', getValidCalendarColor(user.color));

      const avatar = document.createElement('span');
      avatar.className = 'user-avatar-placeholder';
      avatar.textContent = getProfileInitials(user.name);
      avatar.setAttribute('aria-hidden', 'true');

      const info = document.createElement('span');
      info.className = 'user-info';
      const name = document.createElement('span');
      name.className = 'user-name';
      name.textContent = user.name || 'Unnamed profile';
      const details = document.createElement('span');
      details.className = 'user-details';
      details.textContent = calendarIds.length > 0
        ? `${calendarIds.length} routed calendar${calendarIds.length === 1 ? '' : 's'}`
        : 'No calendars routed';
      info.append(name, details);

      const edit = document.createElement('span');
      edit.className = 'user-edit-icon';
      edit.innerHTML = '<i class="material-icons" aria-hidden="true">edit</i>';
      row.setAttribute('aria-label', `Edit ${user.name || 'unnamed profile'}`);
      row.addEventListener('click', () => openEditUserModal(
        user.id,
        user.name || '',
        calendarIds.join(','),
        user.notify_service || '',
        user.color,
        user.icon || 'person'
      ));
      row.append(avatar, info, edit);
      listContainer.appendChild(row);
    });

  } catch (err) {
    console.error('Error fetching users:', err);
    listContainer.innerHTML = '<div class="error-users">Failed to load users</div>';
  }
}

function openEditUserModal(userId, userName, currentCalendar, currentNotify, currentColor, currentIcon) {
  const modal = document.getElementById('edit-user-modal');
  if (!modal) return;

  document.getElementById('edit-user-id').value = userId;
  document.getElementById('edit-user-display-name').textContent = userName;

  const colorInput = document.getElementById('edit-user-color');
  if (colorInput) {
    colorInput.value = currentColor || '#4285f4';
    document.querySelectorAll('#edit-user-color-selector .color-option').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.color === colorInput.value);
    });
  }

  const iconInput = document.getElementById('edit-user-icon');
  if (iconInput) {
    iconInput.value = currentIcon || 'person';
    document.querySelectorAll('#edit-user-icon-selector .icon-option').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.icon === iconInput.value);
    });
  }

  populateEditDropdowns(currentCalendar, currentNotify);

  modal.classList.add('show');
}

async function handleUpdateUser(e) {
  e.preventDefault();
  const userId = document.getElementById('edit-user-id').value;
  const calendarEntityId = Array.from(
    document.querySelectorAll('#edit-user-calendar .cal-checkbox:checked')
  ).map(cb => cb.value);
  const notifyService = document.getElementById('edit-user-notify').value || null;
  const color = document.getElementById('edit-user-color')?.value || '#4285f4';
  const icon = document.getElementById('edit-user-icon')?.value || 'person';

  const btn = e.target.querySelector('button[type="submit"]');
  const originalText = btn.textContent;
  btn.textContent = 'Saving...';
  btn.disabled = true;

  try {
    const resp = await fetch(`api/users/${userId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        calendar_entity_id: calendarEntityId,
        notify_service: notifyService,
        color: color,
        icon: icon
      })
    });

    if (!resp.ok) {
      const errData = await resp.json();
      throw new Error(errData.error || 'Update failed');
    }

    document.getElementById('edit-user-modal').classList.remove('show');
    fetchUsers(); // Refresh list
    loadCalendarManagement();
  } catch (err) {
    showAppNotice('Profile not saved', err.message);
  } finally {
    btn.textContent = originalText;
    btn.disabled = false;
  }
}

async function handleCreateUser(e) {
  e.preventDefault();
  const nameInput = document.getElementById('new-user-name');
  const name = nameInput.value.trim();
  if (!name) return;

  const btn = e.target.querySelector('button[type="submit"]');
  const originalText = btn.textContent;
  btn.textContent = 'Creating...';
  btn.disabled = true;

  try {
    const resp = await fetch('api/users', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name,
        calendar_entity_id: Array.from(
          document.querySelectorAll('#new-user-calendar .cal-checkbox:checked')
        ).map(cb => cb.value),
        notify_service: document.getElementById('new-user-notify').value || null,
        color: document.getElementById('new-user-color')?.dataset.defaultColor === 'true'
          ? null
          : (document.getElementById('new-user-color')?.value || null),
        icon: document.getElementById('new-user-icon')?.value || 'person'
      })
    });

    if (!resp.ok) {
      const errData = await resp.json();
      throw new Error(errData.error || 'Creation failed');
    }

    // Success
    document.getElementById('add-user-modal').classList.remove('show');
    nameInput.value = '';
    fetchUsers(); // Refresh list
    loadCalendarManagement();
    showAppNotice('Profile created', `${name} is ready to use.`);

  } catch (err) {
    showAppNotice('Profile not created', err.message);
  } finally {
    btn.textContent = originalText;
    btn.disabled = false;
  }
}

// ── CALENDAR VISIBILITY MANAGEMENT ───────────────────────────────────────

function updateCalendarManagementSummary() {
  const summary = document.getElementById('calendar-management-summary');
  const toggles = [...document.querySelectorAll('#calendar-management-list .calendar-visibility-toggle')];
  if (!summary || toggles.length === 0) return;

  const enabledCount = toggles.filter(toggle => toggle.checked).length;
  summary.textContent = `${enabledCount} of ${toggles.length} shown`;
}

async function updateCalendarVisibility(calendarId, enabled, toggle, row, status) {
  toggle.disabled = true;
  status.textContent = 'Saving…';
  status.classList.remove('error');

  try {
    const response = await fetch('api/calendar-settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ calendarId, enabled })
    });

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      throw new Error(errorData.error || 'Failed to save calendar visibility');
    }

    row.classList.toggle('is-disabled', !enabled);
    status.textContent = enabled ? 'Shown' : 'Hidden';
    toggle.setAttribute('aria-checked', String(enabled));
    updateCalendarManagementSummary();
    if (calendar) calendar.refetchEvents();
  } catch (err) {
    console.error('[ERROR] Failed to update calendar visibility:', err);
    toggle.checked = !enabled;
    status.textContent = 'Could not save — try again';
    status.classList.add('error');
  } finally {
    toggle.disabled = false;
  }
}

function renderCalendarManagementEmptyState(container, summary) {
  summary.textContent = 'No calendars';
  container.innerHTML = `
    <div class="calendar-management-empty">
      <i class="material-icons" aria-hidden="true">event_busy</i>
      <div>
        <h4>No calendars connected</h4>
        <p>Connect Apple Calendar below, or add a calendar integration in Home Assistant.</p>
      </div>
      <button type="button" class="btn btn-primary" id="connect-first-calendar">Connect a calendar</button>
    </div>
  `;
  document.getElementById('connect-first-calendar')
    ?.addEventListener('click', openCalendarConnectionSettings);
}

function renderCalendarRoutingPreview(preview, calendarItem, profileIds, labelId, profiles, labels) {
  preview.innerHTML = '';
  const icon = document.createElement('i');
  icon.className = 'material-icons';
  icon.setAttribute('aria-hidden', 'true');
  icon.textContent = 'visibility';
  preview.appendChild(icon);

  const sentence = document.createElement('span');
  const calendarName = calendarItem.name || calendarItem.entity_id;
  const selectedProfiles = profiles.filter(profile => profileIds.includes(profile.id));
  const selectedLabel = labels.find(label => label.id === labelId);

  if (selectedProfiles.length === 1) {
    sentence.append(`Events from ${calendarName} will appear in `);
    const profile = selectedProfiles[0];
    const identity = document.createElement('strong');
    identity.className = 'routing-preview-identity';
    identity.style.setProperty('--identity-color', getValidCalendarColor(profile.color));
    identity.textContent = `${profile.name || 'Unnamed profile'}'s color`;
    sentence.append(identity, '.');
  } else if (selectedProfiles.length > 1) {
    sentence.append(`Events from ${calendarName} will be shared with `);
    selectedProfiles.forEach((profile, index) => {
      if (index > 0) sentence.append(index === selectedProfiles.length - 1 ? ' and ' : ', ');
      const identity = document.createElement('strong');
      identity.className = 'routing-preview-identity';
      identity.style.setProperty('--identity-color', getValidCalendarColor(profile.color));
      identity.textContent = profile.name || 'Unnamed profile';
      sentence.appendChild(identity);
    });
    sentence.append(` and use ${selectedProfiles[0].name || 'the first profile'}'s color.`);
  } else if (selectedLabel) {
    sentence.append(`Events from ${calendarName} will appear in the `);
    const identity = document.createElement('strong');
    identity.className = 'routing-preview-identity';
    identity.style.setProperty('--identity-color', getValidCalendarColor(selectedLabel.color));
    identity.textContent = selectedLabel.name;
    sentence.append(identity, ' label color.');
  } else {
    sentence.textContent = `Events from ${calendarName} will use the neutral unassigned style.`;
  }
  preview.appendChild(sentence);
}

function setupCalendarLabelForm() {
  const form = document.getElementById('calendar-label-form');
  const input = document.getElementById('calendar-label-name');
  const status = document.getElementById('calendar-label-status');
  if (!form || !input || !status) return;

  form.onsubmit = async event => {
    event.preventDefault();
    const name = input.value.trim();
    if (!name) {
      status.textContent = 'Enter a label name.';
      status.classList.add('error');
      return;
    }

    const button = form.querySelector('button[type="submit"]');
    button.disabled = true;
    status.textContent = 'Adding…';
    status.classList.remove('error');
    try {
      const response = await fetch('api/calendar-labels', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name })
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'Could not add label');
      input.value = '';
      status.textContent = `${result.name} is ready to assign.`;
      await loadCalendarManagement();
    } catch (error) {
      status.textContent = error.message;
      status.classList.add('error');
    } finally {
      button.disabled = false;
    }
  };
}

function renderCalendarManagementRow(calendarItem, route, profiles, labels, isEnabled) {
  const row = document.createElement('article');
  row.className = `calendar-management-item${isEnabled ? '' : ' is-disabled'}`;

  const swatch = document.createElement('span');
  swatch.className = 'calendar-color-swatch';
  swatch.style.backgroundColor = getValidCalendarColor(calendarItem.color);
  swatch.setAttribute('aria-hidden', 'true');

  const details = document.createElement('div');
  details.className = 'calendar-management-details';
  const name = document.createElement('div');
  name.className = 'calendar-management-name';
  name.textContent = calendarItem.name || calendarItem.entity_id;
  const meta = document.createElement('div');
  meta.className = 'calendar-management-meta';
  const source = document.createElement('span');
  source.className = `calendar-source-badge calendar-source-${calendarItem.source === 'caldav' ? 'icloud' : 'ha'}`;
  source.textContent = calendarItem.source === 'caldav' ? 'iCloud / CalDAV' : 'Home Assistant';
  const account = document.createElement('span');
  account.className = 'calendar-source-account';
  account.textContent = calendarItem.accountName || (calendarItem.source === 'caldav' ? 'Connected iCloud account' : 'Home Assistant');
  meta.append(source, account);
  if (calendarItem.readOnly) {
    const readOnly = document.createElement('span');
    readOnly.className = 'calendar-read-only-badge';
    readOnly.textContent = 'Read-only';
    meta.appendChild(readOnly);
  }
  details.append(name, meta);

  const control = document.createElement('label');
  control.className = 'calendar-visibility-control';
  const visibilityStatus = document.createElement('span');
  visibilityStatus.className = 'calendar-visibility-status';
  visibilityStatus.textContent = isEnabled ? 'Shown' : 'Hidden';
  const toggle = document.createElement('input');
  toggle.type = 'checkbox';
  toggle.className = 'calendar-visibility-toggle';
  toggle.checked = isEnabled;
  toggle.setAttribute('role', 'switch');
  toggle.setAttribute('aria-checked', String(isEnabled));
  toggle.setAttribute('aria-label', `Show ${calendarItem.name || calendarItem.entity_id} on the calendar`);
  const track = document.createElement('span');
  track.className = 'calendar-toggle-track';
  track.setAttribute('aria-hidden', 'true');
  toggle.addEventListener('change', () => {
    updateCalendarVisibility(calendarItem.entity_id, toggle.checked, toggle, row, visibilityStatus);
  });
  control.append(visibilityStatus, toggle, track);

  const routing = document.createElement('div');
  routing.className = 'calendar-routing-controls';
  const routeHeading = document.createElement('div');
  routeHeading.className = 'calendar-routing-heading';
  routeHeading.textContent = 'Destination';
  const profileOptions = document.createElement('div');
  profileOptions.className = 'calendar-profile-options';
  profileOptions.setAttribute('aria-label', 'Route to profiles');
  let selectedProfileIds = [...new Set(route.profileIds || [])].filter(id => profiles.some(profile => profile.id === id));
  let selectedLabelId = route.labelId && labels.some(label => label.id === route.labelId) ? route.labelId : null;
  let savedProfileIds = [...selectedProfileIds];
  let savedLabelId = selectedLabelId;

  const labelControl = document.createElement('label');
  labelControl.className = 'calendar-label-control';
  const labelText = document.createElement('span');
  labelText.textContent = 'Or non-person label';
  const labelSelect = document.createElement('select');
  labelSelect.setAttribute('aria-label', `Non-person label for ${calendarItem.name || calendarItem.entity_id}`);
  const noLabelOption = document.createElement('option');
  noLabelOption.value = '';
  noLabelOption.textContent = 'None';
  labelSelect.appendChild(noLabelOption);
  labels.forEach(label => {
    const option = document.createElement('option');
    option.value = label.id;
    option.textContent = label.name;
    option.selected = label.id === selectedLabelId;
    labelSelect.appendChild(option);
  });
  labelControl.append(labelText, labelSelect);

  const preview = document.createElement('p');
  preview.className = 'calendar-routing-preview';
  preview.setAttribute('aria-live', 'polite');
  const actions = document.createElement('div');
  actions.className = 'calendar-routing-actions';
  const routeStatus = document.createElement('span');
  routeStatus.className = 'calendar-routing-status';
  const saveButton = document.createElement('button');
  saveButton.type = 'button';
  saveButton.className = 'btn btn-primary calendar-routing-save';
  saveButton.textContent = 'Save routing';
  saveButton.disabled = true;
  actions.append(routeStatus, saveButton);

  const profileButtons = profiles.map(profile => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'calendar-profile-option';
    button.style.setProperty('--profile-color', getValidCalendarColor(profile.color));
    button.innerHTML = `<span class="calendar-profile-initials">${escapeHtml(getProfileInitials(profile.name))}</span><span>${escapeHtml(profile.name || 'Unnamed')}</span>`;
    button.setAttribute('aria-pressed', String(selectedProfileIds.includes(profile.id)));
    button.addEventListener('click', () => {
      if (selectedProfileIds.includes(profile.id)) {
        selectedProfileIds = selectedProfileIds.filter(id => id !== profile.id);
      } else {
        selectedProfileIds.push(profile.id);
        selectedLabelId = null;
        labelSelect.value = '';
      }
      button.setAttribute('aria-pressed', String(selectedProfileIds.includes(profile.id)));
      updateRouteState();
    });
    profileOptions.appendChild(button);
    return button;
  });
  if (profiles.length === 0) {
    const empty = document.createElement('span');
    empty.className = 'calendar-profile-options-empty';
    empty.textContent = 'Add a profile below to route person-owned events.';
    profileOptions.appendChild(empty);
  }

  function updateRouteState() {
    const sameProfiles = [...selectedProfileIds].sort().join('|') === [...savedProfileIds].sort().join('|');
    const isDirty = !sameProfiles || selectedLabelId !== savedLabelId;
    saveButton.disabled = !isDirty;
    routeStatus.textContent = isDirty ? 'Previewing unsaved routing' : 'Routing saved';
    routeStatus.classList.toggle('is-dirty', isDirty);
    renderCalendarRoutingPreview(preview, calendarItem, selectedProfileIds, selectedLabelId, profiles, labels);
  }

  labelSelect.addEventListener('change', () => {
    selectedLabelId = labelSelect.value || null;
    if (selectedLabelId) {
      selectedProfileIds = [];
      profileButtons.forEach(button => button.setAttribute('aria-pressed', 'false'));
    }
    updateRouteState();
  });

  saveButton.addEventListener('click', async () => {
    saveButton.disabled = true;
    routeStatus.textContent = 'Saving…';
    routeStatus.classList.remove('error');
    try {
      const response = await fetch('api/calendar-routing', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          calendarId: calendarItem.entity_id,
          profileIds: selectedProfileIds,
          labelId: selectedLabelId
        })
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'Could not save routing');
      savedProfileIds = [...selectedProfileIds];
      savedLabelId = selectedLabelId;
      updateRouteState();
      if (calendar) calendar.refetchEvents();
      fetchUsers();
    } catch (error) {
      routeStatus.textContent = `${error.message} — try again`;
      routeStatus.classList.add('error');
      saveButton.disabled = false;
    }
  });

  routing.append(routeHeading, profileOptions, labelControl, preview, actions);
  row.append(swatch, details, control, routing);
  updateRouteState();
  return row;
}

async function loadCalendarManagement() {
  const container = document.getElementById('calendar-management-list');
  const summary = document.getElementById('calendar-management-summary');
  if (!container || !summary) return;
  setupCalendarLabelForm();

  container.innerHTML = `
    <div class="calendar-management-loading">
      <i class="material-icons spin" aria-hidden="true">refresh</i>
      Loading calendars…
    </div>
  `;
  summary.textContent = 'Loading…';

  try {
    const [calendarsResponse, settingsResponse, routingResponse, profilesResponse] = await Promise.all([
      fetch('api/ha/calendars'),
      fetch('api/calendar-settings'),
      fetch('api/calendar-routing'),
      fetch('api/users')
    ]);
    if (![calendarsResponse, settingsResponse, routingResponse, profilesResponse].every(response => response.ok)) {
      throw new Error('Failed to load calendar routing');
    }

    const calendars = await calendarsResponse.json();
    const settings = await settingsResponse.json();
    const routingData = await routingResponse.json();
    const profiles = await profilesResponse.json();
    settingsProfileCache = Array.isArray(profiles) ? profiles : [];
    if (!Array.isArray(calendars) || calendars.length === 0) {
      renderCalendarManagementEmptyState(container, summary);
      return;
    }

    const disabledCalendarIds = new Set(settings.disabledCalendarIds || []);
    const routes = routingData.routes || {};
    const labels = Array.isArray(routingData.labels) ? routingData.labels : [];
    container.innerHTML = '';
    calendars.forEach(calendarItem => {
      container.appendChild(renderCalendarManagementRow(
        calendarItem,
        routes[calendarItem.entity_id] || { profileIds: [], labelId: null },
        settingsProfileCache,
        labels,
        !disabledCalendarIds.has(calendarItem.entity_id)
      ));
    });
    updateCalendarManagementSummary();
  } catch (err) {
    console.error('[ERROR] Failed to load calendar management:', err);
    summary.textContent = 'Unavailable';
    container.innerHTML = `
      <div class="calendar-management-error">
        <i class="material-icons" aria-hidden="true">error_outline</i>
        <span>Calendar routing could not be loaded.</span>
        <button type="button" class="btn btn-secondary" id="retry-calendar-management">Retry</button>
      </div>
    `;
    document.getElementById('retry-calendar-management')
      ?.addEventListener('click', loadCalendarManagement);
  }
}

// ── CALDAV ACCOUNT MANAGEMENT ────────────────────────────────────────────

async function fetchCalDAVAccounts() {
  const container = document.getElementById('caldav-accounts-list');
  if (!container) return;

  try {
    const resp = await fetch('api/caldav/accounts');
    if (!resp.ok) throw new Error('Failed to fetch accounts');
    const accounts = await resp.json();

    if (accounts.length === 0) {
      container.innerHTML = '<div class="no-accounts" style="padding: 10px; opacity: 0.6;">No calendar accounts connected yet.</div>';
      return;
    }

    let html = '';
    accounts.forEach(acc => {
      const calCount = (acc.calendars || []).length;
      html += `
        <div class="caldav-account-item" data-account-id="${acc.id}">
          <div class="caldav-account-info">
            <div class="caldav-account-icon">🍎</div>
            <div class="caldav-account-details">
              <div class="caldav-account-email">${acc.appleId}</div>
              <div class="caldav-account-meta">${calCount} calendar${calCount !== 1 ? 's' : ''} · Connected ${new Date(acc.connectedAt).toLocaleDateString()}</div>
            </div>
          </div>
          <button class="btn btn-small btn-danger caldav-disconnect-btn" onclick="disconnectCalDAVAccount('${acc.id}')">
            <i class="material-icons" style="font-size:16px;">link_off</i> Disconnect
          </button>
        </div>
      `;
    });
    container.innerHTML = html;
  } catch (err) {
    console.error('Error fetching CalDAV accounts:', err);
    container.innerHTML = '<div class="error-accounts">Failed to load accounts</div>';
  }
}

async function connectAppleCalendar() {
  const appleIdInput = document.getElementById('caldav-apple-id');
  const passwordInput = document.getElementById('caldav-app-password');
  const statusEl = document.getElementById('caldav-connect-status');
  const connectBtn = document.getElementById('caldav-connect-btn');

  const appleId = appleIdInput.value.trim();
  const appPassword = passwordInput.value.trim();

  if (!appleId || !appPassword) {
    statusEl.textContent = 'Please enter your Apple ID and app-specific password.';
    statusEl.className = 'caldav-connect-status error';
    statusEl.style.display = 'block';
    return;
  }

  connectBtn.disabled = true;
  connectBtn.innerHTML = '<i class="material-icons">hourglass_empty</i> Connecting...';
  statusEl.textContent = 'Connecting to Apple Calendar...';
  statusEl.className = 'caldav-connect-status info';
  statusEl.style.display = 'block';

  try {
    const resp = await fetch('api/caldav/connect', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ appleId, appPassword })
    });

    if (!resp.ok) {
      const errData = await resp.json();
      throw new Error(errData.error || 'Connection failed');
    }

    const account = await resp.json();
    const calCount = (account.calendars || []).length;

    statusEl.textContent = `✓ Connected! Found ${calCount} calendar${calCount !== 1 ? 's' : ''}.`;
    statusEl.className = 'caldav-connect-status success';

    // Clear inputs
    appleIdInput.value = '';
    passwordInput.value = '';

    // Refresh accounts list
    fetchCalDAVAccounts();
    loadCalendarManagement();
    refreshCalendarAvailability();

    // Hide success message after 3 seconds
    setTimeout(() => {
      statusEl.style.display = 'none';
    }, 3000);

  } catch (err) {
    statusEl.textContent = `✗ ${err.message}`;
    statusEl.className = 'caldav-connect-status error';
  } finally {
    connectBtn.disabled = false;
    connectBtn.innerHTML = '<i class="material-icons">link</i> Connect Apple Calendar';
  }
}

async function disconnectCalDAVAccount(accountId) {
  if (!(await requestAppConfirmation('Disconnect calendar?', 'Events from this account will no longer appear.', 'Disconnect'))) {
    return;
  }

  try {
    const resp = await fetch(`api/caldav/accounts/${accountId}`, {
      method: 'DELETE'
    });

    if (!resp.ok) {
      const errData = await resp.json();
      throw new Error(errData.error || 'Failed to disconnect');
    }

    fetchCalDAVAccounts(); // Refresh
    loadCalendarManagement();
    refreshCalendarAvailability();
  } catch (err) {
    showAppNotice('Calendar not disconnected', err.message);
  }
}

// ── SETTINGS PAGE CALDAV INITIALIZATION ──────────────────────────────────

function initializeCalDAVSettings() {
  // Load connected accounts
  fetchCalDAVAccounts();

  // Wire up connect button
  const connectBtn = document.getElementById('caldav-connect-btn');
  if (connectBtn) {
    connectBtn.addEventListener('click', connectAppleCalendar);
  }

  // Wire up sync button
  const syncBtn = document.getElementById('caldav-sync-btn');
  if (syncBtn) {
    syncBtn.addEventListener('click', handleCalDAVSync);
  }

  // Wire up edit user form
  const editForm = document.getElementById('edit-user-form');
  if (editForm) {
    editForm.addEventListener('submit', handleUpdateUser);
  }

}

async function handleCalDAVSync() {
  const syncBtn = document.getElementById('caldav-sync-btn');
  const logsEl = document.getElementById('caldav-sync-logs');

  if (!syncBtn || !logsEl) return;

  logsEl.style.display = 'block';
  logsEl.textContent = 'Initiating manual CalDAV synchronization...\nFetching accounts and contacting iCloud servers...';
  syncBtn.disabled = true;
  syncBtn.innerHTML = '<i class="material-icons rotating">sync</i> Syncing...';

  try {
    const res = await fetch('api/caldav/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' }
    });

    const data = await res.json();

    if (data.success) {
      logsEl.textContent += '\n\n' + data.logs.join('\n');
      logsEl.textContent += `\n\n[DONE] Synchronization complete. ${data.total} total events currently stored. Refreshing calendar...`;
      if (calendar) calendar.refetchEvents();
    } else {
      logsEl.textContent += '\n\n[ERROR] Sync failed: ' + (data.error || 'Unknown error');
      if (data.logs) {
        logsEl.textContent += '\n' + data.logs.join('\n');
      }
    }
  } catch (err) {
    logsEl.textContent += '\n\n[FATAL ERROR] ' + err.message;
  } finally {
    syncBtn.disabled = false;
    syncBtn.innerHTML = '<i class="material-icons" style="font-size: 18px;">sync</i> Sync Now';
  }
}


// ── Automatic refresh ────────────────────────────────────────────────────
// This runs on a wall-mounted display nobody touches for days. Nothing refetched
// events on a timer, so the board stayed stale until someone interacted with it.
const CALENDAR_REFRESH_MS = 5 * 60 * 1000;
let calendarRefreshTimer = null;
let calendarVisibilityHooked = false;

function getLocalCalendarDay(date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function syncCalendarDay(now = new Date()) {
  if (!calendar) return false;
  const today = getLocalCalendarDay(now);
  const previousDay = calendarCurrentDay;
  if (previousDay && today.getTime() === previousDay.getTime()) return false;

  if (previousDay) {
    // Follow today across day/week/month boundaries, but keep a period the user
    // deliberately browsed to. currentStart/End exclude month-view padding days.
    const { currentStart, currentEnd } = calendar.view;
    if (previousDay >= currentStart && previousDay < currentEnd) calendar.today();
    calendar.render();
    updateCalendarTopbar();
  }
  calendarCurrentDay = today;
  return Boolean(previousDay);
}

function refreshCalendarData() {
  try {
    updateTime();
    syncCalendarDay();
    if (typeof calendar !== 'undefined' && calendar) calendar.refetchEvents();
    if (typeof fetchWeather === 'function') fetchWeather();
  } catch (err) {
    console.warn('[WARN] Auto-refresh failed:', err);
  }
}

function startCalendarAutoRefresh() {
  // The page loader re-enters pages, so guard against stacking timers.
  stopCalendarAutoRefresh();
  syncCalendarDay();

  if (document.visibilityState !== 'hidden') {
    calendarRefreshTimer = setInterval(refreshCalendarData, CALENDAR_REFRESH_MS);
  }

  if (!calendarVisibilityHooked) {
    calendarVisibilityHooked = true;
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') {
        stopCalendarAutoRefresh();
      } else {
        refreshCalendarData();
        if (!calendarRefreshTimer) {
          calendarRefreshTimer = setInterval(refreshCalendarData, CALENDAR_REFRESH_MS);
        }
      }
    });
    const refreshOnResume = () => {
      if (document.visibilityState !== 'hidden') refreshCalendarData();
    };
    window.addEventListener('focus', refreshOnResume);
    window.addEventListener('pageshow', refreshOnResume);
  }
}

function stopCalendarAutoRefresh() {
  if (calendarRefreshTimer) {
    clearInterval(calendarRefreshTimer);
    calendarRefreshTimer = null;
  }
}

// ── Event details ────────────────────────────────────────────────────────
// eventClick previously only console.logged, so tapping an event on the
// touchscreen appeared to do nothing.
function formatEventWhen(ev) {
  const start = ev.start;
  const end = ev.end;
  if (!start) return '';

  const dayFmt = { weekday: 'long', month: 'long', day: 'numeric' };
  const timeFmt = { hour: 'numeric', minute: '2-digit' };

  if (ev.allDay) {
    // FullCalendar's all-day end is exclusive; step back a day for display.
    const lastDay = end ? new Date(end.getTime() - 86400000) : start;
    const sameDay = lastDay.toDateString() === start.toDateString();
    return sameDay
      ? `${start.toLocaleDateString(undefined, dayFmt)} · All day`
      : `${start.toLocaleDateString(undefined, dayFmt)} – ${lastDay.toLocaleDateString(undefined, dayFmt)} · All day`;
  }

  const startStr = `${start.toLocaleDateString(undefined, dayFmt)}, ${start.toLocaleTimeString(undefined, timeFmt)}`;
  if (!end) return startStr;
  return end.toDateString() === start.toDateString()
    ? `${startStr} – ${end.toLocaleTimeString(undefined, timeFmt)}`
    : `${startStr} – ${end.toLocaleDateString(undefined, dayFmt)}, ${end.toLocaleTimeString(undefined, timeFmt)}`;
}

function showEventDetails(ev) {
  const modal = document.getElementById('event-detail-modal');
  if (!modal || !ev) return;

  const props = ev.extendedProps || {};
  const set = (id, value, isHideable) => {
    const el = document.getElementById(id);
    if (!el) return;
    if (isHideable) {
      if (value) { el.textContent = value; el.hidden = false; }
      else { el.textContent = ''; el.hidden = true; }
    } else {
      el.textContent = value || '';
    }
  };

  set('event-detail-title', ev.title || 'Event');
  set('event-detail-when', formatEventWhen(ev));
  set('event-detail-location', props.location, true);
  set('event-detail-description', props.description, true);
  set(
    'event-detail-access',
    props.readOnly ? 'Read-only sync · Edit this event in Apple Calendar.' : '',
    true
  );

  const meta = document.getElementById('event-detail-meta');
  if (meta) {
    const chips = [];
    const profileIds = Array.isArray(props.profileIds) ? props.profileIds : (props.userId ? [props.userId] : []);
    const owners = typeof allCalendarUsers !== 'undefined'
      ? profileIds.map(profileId => (allCalendarUsers || []).find(user => user.id === profileId)).filter(Boolean)
      : [];
    if (owners.length > 0) {
      owners.forEach(owner => {
        chips.push(`<span class="event-detail-chip" style="--chip-color:${getValidCalendarColor(owner.color)}">${escapeHtml(owner.name)}</span>`);
      });
    } else if (props.labelId && props.labelName) {
      chips.push(`<span class="event-detail-chip" style="--chip-color:${getValidCalendarColor(props.labelColor)}">${escapeHtml(props.labelName)}</span>`);
    } else {
      chips.push('<span class="event-detail-chip event-detail-chip-muted">Unassigned</span>');
    }
    const calName = props.calendarName || props.calendar_entity_id;
    if (calName) chips.push(`<span class="event-detail-chip event-detail-chip-muted">${escapeHtml(String(calName))}</span>`);
    const sourceName = (props.sourceType || props.source) === 'caldav'
      ? `iCloud / CalDAV${props.sourceAccountName ? ` · ${props.sourceAccountName}` : ''}`
      : 'Home Assistant';
    chips.push(`<span class="event-detail-chip event-detail-chip-muted">${escapeHtml(sourceName)}</span>`);
    if (props.readOnly) chips.push('<span class="event-detail-chip event-detail-chip-readonly">Read-only</span>');
    meta.innerHTML = chips.join('');
  }

  modal.classList.add('show');
}

function hideEventDetails() {
  const modal = document.getElementById('event-detail-modal');
  if (modal) modal.classList.remove('show');
}

document.addEventListener('click', (e) => {
  if (e.target.closest('#event-detail-close')) { hideEventDetails(); return; }
  const modal = document.getElementById('event-detail-modal');
  if (modal && e.target === modal) hideEventDetails();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') hideEventDetails();
});

// Initials for a profile chip: "Morgan Lee" -> "ML", "Sam" -> "S".
function getProfileInitials(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].charAt(0).toUpperCase();
  return (parts[0].charAt(0) + parts[parts.length - 1].charAt(0)).toUpperCase();
}
