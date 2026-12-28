import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, BookOpen, Code2, Globe, LayoutGrid } from 'lucide-react';
import type {
  AccountGroup,
  BookmarkItem,
  BrowserConfig,
  BrowserTab,
  HistoryItem,
  HomeTemplateId,
  QuickSite,
  SiteCategory,
  StudioView,
} from './types/browser';
import {
  DEFAULT_ACCOUNT_GROUPS,
  DEFAULT_CONFIG,
  DEFAULT_QUICK_SITES,
  deriveTitleFromUrl,
  GROUP_COLOR_SWATCHES,
  makeId,
  normalizeUrlInput,
  resolveInputToUrl,
} from './lib/browserUtils';
import { downloadAndroidProjectZip } from './lib/androidProjectGenerator';
import { Header } from './components/Header';
import { MobileBrowserFrame } from './components/MobileBrowserFrame';
import { QuickSitesManager } from './components/QuickSitesManager';
import { ApkStudioPanel } from './components/ApkStudioPanel';
import { GithubGuidePanel } from './components/GithubGuidePanel';

const HERO_SHOWCASE_IMG = '/src/assets/images/ryft_hero_banner_1798455941305.jpg';
const SPEED_LAYERS_IMG = '/src/assets/images/ryft_engine_visual_1798455942206.jpg';

const STORAGE_KEYS = {
  config: 'ryft.config.v2',
  groups: 'turbobrowser.groups.v3',
  sites: 'turbobrowser.sites.v3',
  bookmarks: 'turbobrowser.bookmarks.v1',
  history: 'turbobrowser.history.v1',
  theme: 'turbobrowser.theme.v1',
  homeTemplate: 'turbobrowser.homeTemplate.v1',
  wallpaperId: 'turbobrowser.wallpaper.v1',
  accountSeq: 'turbobrowser.accountSeq.v1',
  appLock: 'turbobrowser.appLock.v1',
  extAppLock: 'turbobrowser.extAppLock.v1',
};

interface StoredExternalAppLock {
  enabled: boolean;
  lockedIds: string[];
}

interface StoredAppLock {
  enabled: boolean;
  salt: string;
  hash: string;
}

async function computePatternHash(salt: string, pattern: number[]): Promise<string> {
  const payload = `${salt}:${pattern.join('-')}`;
  const data = new TextEncoder().encode(payload);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function makeSaltHex(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function readStorage<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function createEmptyTab(isIncognito = false, desktopDefault = false): BrowserTab {
  return {
    id: makeId('tab'),
    title: isIncognito ? 'Private Tab' : 'New Tab',
    url: '',
    historyStack: [],
    historyIndex: -1,
    isIncognito,
    isDesktopMode: desktopDefault,
    isLoading: false,
    progress: 0,
  };
}

export default function App() {
  const [config, setConfig] = useState<BrowserConfig>(() => ({
    ...DEFAULT_CONFIG,
    ...readStorage<Partial<BrowserConfig>>(STORAGE_KEYS.config, {}),
  }));
  const [accountGroups, setAccountGroups] = useState<AccountGroup[]>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.groups);
      if (raw === null) return DEFAULT_ACCOUNT_GROUPS;
      return JSON.parse(raw) as AccountGroup[];
    } catch {
      return DEFAULT_ACCOUNT_GROUPS;
    }
  });
  const [quickSites, setQuickSites] = useState<QuickSite[]>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.sites);
      if (raw === null) return DEFAULT_QUICK_SITES;
      return JSON.parse(raw) as QuickSite[];
    } catch {
      return DEFAULT_QUICK_SITES;
    }
  });
  const [bookmarks, setBookmarks] = useState<BookmarkItem[]>(() =>
    readStorage<BookmarkItem[]>(STORAGE_KEYS.bookmarks, [])
  );
  const [history, setHistory] = useState<HistoryItem[]>(() =>
    readStorage<HistoryItem[]>(STORAGE_KEYS.history, [])
  );
  const [isDark, setIsDark] = useState<boolean>(() =>
    readStorage<boolean>(STORAGE_KEYS.theme, true)
  );
  const [homeTemplate, setHomeTemplate] = useState<HomeTemplateId>(() =>
    readStorage<HomeTemplateId>(STORAGE_KEYS.homeTemplate, 'simple')
  );
  const [wallpaperId, setWallpaperId] = useState<string>(() =>
    readStorage<string>(STORAGE_KEYS.wallpaperId, 'none')
  );

  const [tabs, setTabs] = useState<BrowserTab[]>(() => [
    createEmptyTab(false, DEFAULT_CONFIG.desktopModeDefault),
  ]);
  const [activeTabId, setActiveTabId] = useState<string>(() => tabs[0].id);
  const [activeView, setActiveView] = useState<StudioView>('browser');
  const [isExporting, setIsExporting] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [heroImgFailed, setHeroImgFailed] = useState(false);
  const [engineImgFailed, setEngineImgFailed] = useState(false);
  const [appLock, setAppLock] = useState<StoredAppLock>(() =>
    readStorage<StoredAppLock>(STORAGE_KEYS.appLock, { enabled: false, salt: '', hash: '' })
  );
  const [extAppLock, setExtAppLock] = useState<StoredExternalAppLock>(() =>
    readStorage<StoredExternalAppLock>(STORAGE_KEYS.extAppLock, { enabled: false, lockedIds: [] })
  );
  const accountSeqRef = useRef<number>(readStorage<number>(STORAGE_KEYS.accountSeq, 2));

  const loadTimerRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const activeTab = tabs.find((t) => t.id === activeTabId) ?? tabs[0];

  useEffect(() => {
    document.documentElement.classList.toggle('dark', isDark);
    localStorage.setItem(STORAGE_KEYS.theme, JSON.stringify(isDark));
  }, [isDark]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.homeTemplate, JSON.stringify(homeTemplate));
  }, [homeTemplate]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.wallpaperId, JSON.stringify(wallpaperId));
  }, [wallpaperId]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.config, JSON.stringify(config));
  }, [config]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.groups, JSON.stringify(accountGroups));
  }, [accountGroups]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.sites, JSON.stringify(quickSites));
  }, [quickSites]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.bookmarks, JSON.stringify(bookmarks));
  }, [bookmarks]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.history, JSON.stringify(history));
  }, [history]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.appLock, JSON.stringify(appLock));
  }, [appLock]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.extAppLock, JSON.stringify(extAppLock));
  }, [extAppLock]);

  const handleToggleExtAppLock = () => {
    if (!extAppLock.enabled && !(appLock.enabled && appLock.hash)) {
      showToast('Set a 3×3 pattern lock first');
      return false;
    }
    const next = !extAppLock.enabled;
    setExtAppLock((prev) => ({ ...prev, enabled: next }));
    showToast(next ? 'External App Lock ON (APK permissions required on phone)' : 'External App Lock paused');
    return true;
  };

  const handleToggleLockedAppId = (appId: string) => {
    setExtAppLock((prev) => {
      const exists = prev.lockedIds.includes(appId);
      const nextIds = exists
        ? prev.lockedIds.filter((id) => id !== appId)
        : [...prev.lockedIds, appId];
      return { ...prev, lockedIds: nextIds };
    });
  };

  const handleSaveAppLockPattern = async (pattern: number[]) => {
    const salt = makeSaltHex();
    const hash = await computePatternHash(salt, pattern);
    setAppLock({ enabled: true, salt, hash });
    showToast('Pattern lock enabled');
  };

  const handleVerifyAppLockPattern = async (pattern: number[]) => {
    if (!appLock.salt || !appLock.hash) return false;
    const computed = await computePatternHash(appLock.salt, pattern);
    return computed === appLock.hash;
  };

  const handleClearAppLockPattern = () => {
    setAppLock({ enabled: false, salt: '', hash: '' });
    showToast('Pattern lock turned OFF');
  };

  useEffect(() => {
    return () => {
      if (loadTimerRef.current) window.clearTimeout(loadTimerRef.current);
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    };
  }, []);

  const showToast = (message: string) => {
    setToast(message);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2600);
  };

  const triggerLoadingAnimation = (tabId: string) => {
    if (loadTimerRef.current) window.clearTimeout(loadTimerRef.current);
    setTabs((prev) =>
      prev.map((t) => (t.id === tabId ? { ...t, isLoading: true, progress: 38 } : t))
    );
    loadTimerRef.current = window.setTimeout(() => {
      setTabs((prev) =>
        prev.map((t) => (t.id === tabId ? { ...t, progress: 82 } : t))
      );
      loadTimerRef.current = window.setTimeout(() => {
        setTabs((prev) =>
          prev.map((t) => (t.id === tabId ? { ...t, isLoading: false, progress: 100 } : t))
        );
      }, 140);
    }, 120);
  };

  const recordHistory = (title: string, url: string, isIncognito: boolean) => {
    if (isIncognito || !url) return;
    setHistory((prev) => {
      const cleaned = prev.filter((item) => item.url !== url);
      return [{ id: makeId('hist'), title, url, visitedAt: Date.now() }, ...cleaned].slice(0, 120);
    });
  };

  const handleNavigate = (rawInput: string) => {
    const resolved = resolveInputToUrl(rawInput, config.searchEngine);
    if (!resolved) return;
    const title = deriveTitleFromUrl(resolved);

    setTabs((prev) =>
      prev.map((tab) => {
        if (tab.id !== activeTab.id) return tab;
        const baseStack = tab.historyStack.slice(0, tab.historyIndex + 1);
        const nextStack = [...baseStack, resolved];
        return {
          ...tab,
          url: resolved,
          title,
          historyStack: nextStack,
          historyIndex: nextStack.length - 1,
          openedFromTabTitle: undefined,
        };
      })
    );
    recordHistory(title, resolved, activeTab.isIncognito);
    triggerLoadingAnimation(activeTab.id);
    setActiveView('browser');
  };

  const handleBack = () => {
    if (activeTab.historyIndex > 0) {
      const nextIndex = activeTab.historyIndex - 1;
      const targetUrl = activeTab.historyStack[nextIndex];
      setTabs((prev) =>
        prev.map((t) =>
          t.id === activeTab.id
            ? {
                ...t,
                url: targetUrl,
                title: deriveTitleFromUrl(targetUrl),
                historyIndex: nextIndex,
                openedFromTabTitle: undefined,
              }
            : t
        )
      );
      triggerLoadingAnimation(activeTab.id);
    } else if (activeTab.url) {
      handleGoHome();
    }
  };

  const handleForward = () => {
    if (activeTab.historyIndex < activeTab.historyStack.length - 1) {
      const nextIndex = activeTab.historyIndex + 1;
      const targetUrl = activeTab.historyStack[nextIndex];
      setTabs((prev) =>
        prev.map((t) =>
          t.id === activeTab.id
            ? {
                ...t,
                url: targetUrl,
                title: deriveTitleFromUrl(targetUrl),
                historyIndex: nextIndex,
                openedFromTabTitle: undefined,
              }
            : t
        )
      );
      triggerLoadingAnimation(activeTab.id);
    }
  };

  const handleReload = () => {
    if (!activeTab.url) return;
    triggerLoadingAnimation(activeTab.id);
  };

  const handleGoHome = () => {
    setTabs((prev) =>
      prev.map((t) =>
        t.id === activeTab.id
          ? {
              ...t,
              url: '',
              title: t.isIncognito ? 'Private Tab' : 'New Tab',
              historyIndex: -1,
              openedFromTabTitle: undefined,
            }
          : t
      )
    );
  };

  const nextAccountLabel = () => {
    const num = accountSeqRef.current;
    accountSeqRef.current = num + 1;
    localStorage.setItem(STORAGE_KEYS.accountSeq, JSON.stringify(accountSeqRef.current));
    return `A${num}`;
  };

  const handleCreateTab = (
    initialUrl = '',
    isIncognito = false,
    openedFromTitle?: string,
    profileId = 'default',
    profileLabel = ''
  ) => {
    const resolved = initialUrl ? resolveInputToUrl(initialUrl, config.searchEngine) : '';
    const title = resolved
      ? deriveTitleFromUrl(resolved)
      : isIncognito
        ? 'Private Tab'
        : profileId !== 'default' && profileLabel
          ? `${profileLabel} Tab`
          : 'New Tab';
    const newTab: BrowserTab = {
      id: makeId('tab'),
      title,
      url: resolved,
      historyStack: resolved ? [resolved] : [],
      historyIndex: resolved ? 0 : -1,
      isIncognito,
      isDesktopMode: config.desktopModeDefault,
      isLoading: false,
      progress: 0,
      openedFromTabTitle: openedFromTitle,
      profileId,
      profileLabel,
    };
    setTabs((prev) => [...prev, newTab]);
    setActiveTabId(newTab.id);
    if (resolved) {
      recordHistory(title, resolved, isIncognito);
      triggerLoadingAnimation(newTab.id);
      if (openedFromTitle) {
        showToast(`Opened "${title}" inside a new ${config.appName} tab`);
      }
    } else if (profileId !== 'default' && profileLabel) {
      showToast(`Separate account tab (${profileLabel}) ready`);
    }
  };

  const handleOpenQuickSite = (site: QuickSite) => {
    const siteProfile = site.profileId || 'default';
    const activeProfile = activeTab.profileId || 'default';
    if (!activeTab.isIncognito && activeProfile === siteProfile) {
      handleNavigate(site.url);
    } else {
      handleCreateTab(site.url, false, undefined, siteProfile, site.profileLabel || '');
    }
  };

  const handleCloseTab = (id: string) => {
    setTabs((prev) => {
      if (prev.length === 1) {
        const fresh = createEmptyTab(false, config.desktopModeDefault);
        setActiveTabId(fresh.id);
        return [fresh];
      }
      const idx = prev.findIndex((t) => t.id === id);
      const remaining = prev.filter((t) => t.id !== id);
      if (id === activeTabId) {
        const nextTab = remaining[Math.max(0, idx - 1)] ?? remaining[0];
        setActiveTabId(nextTab.id);
      }
      return remaining;
    });
  };

  const handleCloseAllTabs = () => {
    const fresh = createEmptyTab(false, config.desktopModeDefault);
    setTabs([fresh]);
    setActiveTabId(fresh.id);
    showToast('All tabs closed');
  };

  const handleToggleBookmark = (title: string, url: string) => {
    setBookmarks((prev) => {
      const exists = prev.some((b) => b.url === url);
      if (exists) {
        showToast('Bookmark removed');
        return prev.filter((b) => b.url !== url);
      }
      showToast('Bookmark saved');
      return [{ id: makeId('bm'), title, url, addedAt: Date.now() }, ...prev];
    });
  };

  const handleRemoveBookmark = (id: string) => {
    setBookmarks((prev) => prev.filter((b) => b.id !== id));
    showToast('Bookmark removed');
  };

  const handleAddGroup = (name: string, color: string, emailHint = '') => {
    const cleanName = name.trim();
    if (!cleanName) return;
    const id = makeId('grp');
    const profileId = `acct_${Date.now()}`;
    const newGroup: AccountGroup = {
      id,
      name: cleanName,
      emailHint: emailHint.trim() || 'Isolated account',
      color: color || GROUP_COLOR_SWATCHES[0].value,
      profileId,
      createdAt: Date.now(),
    };
    setAccountGroups((prev) => {
      const otherIdx = prev.findIndex((g) => g.isOther || g.id === 'grp-other');
      if (otherIdx === -1) return [...prev, newGroup];
      return [...prev.slice(0, otherIdx), newGroup, ...prev.slice(otherIdx)];
    });
    showToast(`Added "${cleanName}" space`);
  };

  const handleUpdateGroup = (id: string, patch: Partial<Pick<AccountGroup, 'name' | 'color' | 'emailHint'>>) => {
    setAccountGroups((prev) =>
      prev.map((g) => (g.id === id ? { ...g, ...patch } : g))
    );
    if (patch.name) {
      setQuickSites((prev) =>
        prev.map((s) => (s.groupId === id ? { ...s, profileLabel: patch.name } : s))
      );
    }
    showToast('Space updated');
  };

  const handleDeleteGroup = (id: string) => {
    const target = accountGroups.find((g) => g.id === id);
    if (!target) return;
    setAccountGroups((prev) => prev.filter((g) => g.id !== id));
    setQuickSites((prev) => prev.filter((s) => s.groupId !== id));
    showToast(`Deleted "${target.name}"`);
  };

  const handleClearAllDefaults = () => {
    setAccountGroups([]);
    setQuickSites([]);
    showToast('All tabs and apps cleared — clean home ready');
  };

  const handleRestoreDefaults = () => {
    setAccountGroups(DEFAULT_ACCOUNT_GROUPS);
    setQuickSites(DEFAULT_QUICK_SITES);
    showToast('Default 4 account spaces restored');
  };

  const handleMoveSiteInGroup = (groupId: string, siteId: string, direction: 'left' | 'right') => {
    setQuickSites((prev) => {
      const indices: number[] = [];
      prev.forEach((s, idx) => {
        if ((s.groupId || 'grp-other') === groupId) indices.push(idx);
      });
      const posInGroup = indices.findIndex((i) => prev[i].id === siteId);
      if (posInGroup === -1) return prev;
      const targetPos = direction === 'left' ? posInGroup - 1 : posInGroup + 1;
      if (targetPos < 0 || targetPos >= indices.length) return prev;
      const next = [...prev];
      const idxA = indices[posInGroup];
      const idxB = indices[targetPos];
      const temp = next[idxA];
      next[idxA] = next[idxB];
      next[idxB] = temp;
      return next;
    });
  };

  const handleAddSite = (
    name: string,
    rawUrl: string,
    category: Exclude<SiteCategory, 'All'> = 'Tools',
    accent = config.accentColor,
    separateAccount = false,
    customAccountLabel = '',
    groupId?: string
  ) => {
    const normalized = normalizeUrlInput(rawUrl);
    if (!normalized) return;
    const otherGroup = accountGroups.find((g) => g.isOther || g.id === 'grp-other') ?? accountGroups[accountGroups.length - 1];
    const targetGroup = groupId
      ? accountGroups.find((g) => g.id === groupId) ?? otherGroup
      : otherGroup;
    const profileId = separateAccount
      ? `acct_${Date.now()}`
      : targetGroup?.profileId || 'default';
    const profileLabel = separateAccount
      ? customAccountLabel.trim() || nextAccountLabel()
      : targetGroup && !targetGroup.isOther
        ? targetGroup.name
        : '';
    setQuickSites((prev) => [
      ...prev,
      {
        id: makeId('site'),
        name,
        url: normalized,
        category,
        accent,
        createdAt: Date.now(),
        groupId: targetGroup?.id || 'grp-other',
        profileId,
        profileLabel,
      },
    ]);
    showToast(
      targetGroup
        ? `Added "${name}" to ${targetGroup.name}`
        : `Added "${name}" to Speed Dial`
    );
  };

  const handleUpdateSite = (
    id: string,
    patch: { name?: string; url?: string; groupId?: string }
  ) => {
    setQuickSites((prev) =>
      prev.map((s) => {
        if (s.id !== id) return s;
        const nextGroup = patch.groupId
          ? accountGroups.find((g) => g.id === patch.groupId)
          : accountGroups.find((g) => g.id === s.groupId);
        const normalizedUrl = patch.url ? normalizeUrlInput(patch.url) : s.url;
        return {
          ...s,
          name: patch.name !== undefined ? patch.name.trim() || s.name : s.name,
          url: normalizedUrl || s.url,
          groupId: nextGroup?.id ?? s.groupId,
          profileId: nextGroup ? nextGroup.profileId : s.profileId,
          profileLabel: nextGroup && !nextGroup.isOther ? nextGroup.name : '',
        };
      })
    );
    showToast('App updated');
  };

  const handleRemoveSite = (id: string) => {
    setQuickSites((prev) => prev.filter((s) => s.id !== id));
    showToast('Shortcut removed');
  };

  const handleUpdateConfig = (patch: Partial<BrowserConfig>) => {
    setConfig((prev) => ({ ...prev, ...patch }));
  };

  const handleCopyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      showToast(`${label} copied to clipboard`);
    } catch {
      showToast('Could not copy automatically — select text manually');
    }
  };

  const handleDownloadZip = async () => {
    setIsExporting(true);
    try {
      const filename = await downloadAndroidProjectZip(config, quickSites, accountGroups);
      showToast(`Downloaded ${filename}`);
    } catch {
      showToast('ZIP export failed — please try again');
    } finally {
      setIsExporting(false);
    }
  };

  const desktopSidePanel =
    activeView === 'sites' ? (
      <QuickSitesManager
        sites={quickSites}
        groups={accountGroups}
        accentColor={config.accentColor}
        onAddSite={(name, url, category, accent, groupId) =>
          handleAddSite(name, url, category, accent, false, '', groupId)
        }
        onRemoveSite={handleRemoveSite}
        onOpenSite={(url) => handleNavigate(url)}
        onResetDefaults={() => {
          setAccountGroups(DEFAULT_ACCOUNT_GROUPS);
          setQuickSites(DEFAULT_QUICK_SITES);
          showToast('Default spaces and websites restored');
        }}
      />
    ) : activeView === 'studio' ? (
      <ApkStudioPanel
        config={config}
        sites={quickSites}
        isDark={isDark}
        onToggleTheme={() => setIsDark((d) => !d)}
        onUpdateConfig={handleUpdateConfig}
        onCopyText={handleCopyText}
        onDownloadZip={handleDownloadZip}
        isExporting={isExporting}
      />
    ) : activeView === 'guide' ? (
      <GithubGuidePanel
        appName={config.appName}
        packageId={config.packageId}
        accentColor={config.accentColor}
        siteCount={quickSites.length}
        onDownloadZip={handleDownloadZip}
        isExporting={isExporting}
      />
    ) : (
      /* Default "Browser" view: Flagship Ryft Studio Showcase beside the live phone */
      <div className="tb-animate-in space-y-10">
        {/* Flagship Hardware Launch Hero */}
        <section className="relative overflow-hidden rounded-[28px] border border-zinc-200/80 bg-[#050507] shadow-[0_24px_70px_-24px_rgba(0,0,0,0.45)] dark:border-white/[0.09]">
          <div className="relative min-h-[340px] w-full sm:min-h-[380px] flex flex-col justify-end">
            {!heroImgFailed ? (
              <img
                src={HERO_SHOWCASE_IMG}
                alt={`${config.appName || 'Ryft'} titanium flagship smartphone render`}
                referrerPolicy="no-referrer"
                onError={() => setHeroImgFailed(true)}
                className="absolute inset-0 h-full w-full object-cover object-center"
              />
            ) : (
              <div className="absolute inset-0 bg-gradient-to-br from-[#050507] via-[#101218] to-[#FF4D2A]/25" />
            )}
            <div
              aria-hidden="true"
              className="absolute inset-0 bg-gradient-to-t from-[#050507] via-[#050507]/72 to-transparent"
            />
            <div
              aria-hidden="true"
              className="absolute inset-0 bg-gradient-to-r from-[#050507]/85 via-[#050507]/35 to-transparent"
            />

            <div className="relative z-10 p-6 sm:p-9 lg:p-10">
              <p className="text-xs font-medium tracking-wide text-zinc-300">
                {config.packageId} · Native Android WebView · Zero iframe
              </p>
              <h1 className="mt-2.5 max-w-2xl font-display text-[clamp(2.15rem,4vw,3.35rem)] font-extrabold leading-[1.03] tracking-[-0.04em] text-white [text-wrap:balance]">
                {config.appName.trim() || 'Ryft'} — तेज़, कूल, आपका अपना ब्राउज़र
              </h1>
              <p className="mt-3 max-w-xl text-[14.5px] leading-relaxed text-zinc-300/90">
                बाईं तरफ़ के लाइव फ़ोन प्रीव्यू में टैब, वॉलपेपर, अकाउंट स्पेस और प्राइवेसी लॉक तुरंत टेस्ट करें। असली APK में हर वेबसाइट बिना iframe सीधे नेटिव{' '}
                <code className="font-mono text-xs text-white">WebView</code> में खुलती है।
              </p>

              <div className="mt-6 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={handleDownloadZip}
                  disabled={isExporting}
                  style={{ backgroundColor: config.accentColor }}
                  className="inline-flex h-11 items-center gap-2 rounded-full px-6 text-xs font-semibold tracking-tight text-white shadow-[0_12px_32px_-10px_rgba(255,77,42,0.8)] transition-all duration-150 hover:brightness-110 active:scale-[0.97] disabled:opacity-60 whitespace-nowrap"
                >
                  <span>{isExporting ? 'Preparing ZIP...' : 'Download Android APK ZIP'}</span>
                  <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => setActiveView('studio')}
                  className="inline-flex h-11 items-center gap-2 rounded-full border border-white/20 bg-white/[0.08] px-5 text-xs font-medium text-white backdrop-blur-md transition-all duration-150 hover:border-white/35 hover:bg-white/[0.14] active:scale-[0.97] whitespace-nowrap"
                >
                  <Code2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Inspect Kotlin Source</span>
                </button>
              </div>
            </div>
          </div>
        </section>

        {/* Unboxed Architectural Metric Strip */}
        <section
          aria-label="Workspace snapshot"
          className="grid grid-cols-3 divide-x divide-zinc-200 border-y border-zinc-200 py-6 dark:divide-white/[0.08] dark:border-white/[0.08]"
        >
          <div className="pr-4 sm:pr-6">
            <div className="font-display text-[clamp(1.75rem,3vw,2.5rem)] font-extrabold leading-none tracking-[-0.04em] text-zinc-950 dark:text-white tabular-nums">
              {quickSites.length}
            </div>
            <div className="mt-1.5 text-xs font-medium text-zinc-500 dark:text-zinc-400">
              Bundled speed dial sites
            </div>
          </div>
          <div className="px-4 sm:px-6">
            <div className="font-display text-[clamp(1.75rem,3vw,2.5rem)] font-extrabold leading-none tracking-[-0.04em] text-zinc-950 dark:text-white tabular-nums">
              {tabs.length}
            </div>
            <div className="mt-1.5 text-xs font-medium text-zinc-500 dark:text-zinc-400">
              Active preview tabs
            </div>
          </div>
          <div className="pl-4 sm:pl-6">
            <div className="font-display text-[clamp(1.75rem,3vw,2.5rem)] font-extrabold leading-none tracking-[-0.04em] text-zinc-950 dark:text-white tabular-nums">
              70+
            </div>
            <div className="mt-1.5 text-xs font-medium text-zinc-500 dark:text-zinc-400">
              Ad &amp; tracker domains blocked
            </div>
          </div>
        </section>

        {/* 2-Column Engine Architecture Showcase */}
        <section className="grid grid-cols-1 items-stretch gap-8 xl:grid-cols-[minmax(0,0.92fr)_minmax(0,1.08fr)]">
          <div className="relative overflow-hidden rounded-[24px] border border-zinc-200/80 bg-[#050507] min-h-[240px] dark:border-white/[0.08]">
            {!engineImgFailed ? (
              <img
                src={SPEED_LAYERS_IMG}
                alt="Parallel smoked obsidian glass layers representing Ryft multi-tab WebView engine"
                referrerPolicy="no-referrer"
                onError={() => setEngineImgFailed(true)}
                className="h-full w-full object-cover object-center"
              />
            ) : (
              <div className="h-full w-full bg-gradient-to-br from-[#050507] via-[#12141B] to-[#FF4D2A]/20" />
            )}
            <div
              aria-hidden="true"
              className="absolute inset-0 bg-gradient-to-t from-[#050507]/90 via-[#050507]/20 to-transparent"
            />
            <div className="absolute bottom-0 left-0 right-0 p-5">
              <p className="text-[11px] font-medium text-zinc-300">
                Parallel Multi-WebView Architecture
              </p>
              <p className="mt-1 font-display text-lg font-bold tracking-tight text-white">
                Isolated tabs, zero Chrome hand-off
              </p>
            </div>
          </div>

          <div className="flex flex-col justify-between divide-y divide-zinc-200 border-y border-zinc-200 dark:divide-white/[0.08] dark:border-white/[0.08]">
            {[
              {
                index: '01',
                title: 'Zero-iframe Native WebView',
                desc: 'हर टैब का अपना असली android.webkit.WebView — YouTube, Instagram और Google लॉगिन सीधे ऐप में।',
              },
              {
                index: '02',
                title: 'In-App New Tabs & Pop-up Shield',
                desc: 'क्लिक किए लिंक हमेशा नए टैब में खुलते हैं और ऑटो पॉप-अप विज्ञापन तुरंत ब्लॉक होते हैं।',
              },
              {
                index: '03',
                title: 'Built-in Ad & Tracker Blocker',
                desc: '70+ एड नेटवर्क फ़िल्टर, CSS कॉस्मेटिक विज्ञापन हाइडिंग और लाइव ब्लॉक काउंट।',
              },
              {
                index: '04',
                title: 'Background Audio Playback',
                desc: 'स्क्रीन बंद होने या ऐप बदलने पर भी मीडिया सेवा और WakeLock से ऑडियो चालू रहता है।',
              },
            ].map((item) => (
              <div
                key={item.index}
                className="flex items-start gap-4 py-4 transition-colors duration-150"
              >
                <span
                  className="font-mono text-xs font-semibold tabular-nums pt-0.5 shrink-0"
                  style={{ color: config.accentColor }}
                >
                  {item.index}
                </span>
                <div className="min-w-0">
                  <h2 className="font-display text-[15.5px] font-bold tracking-[-0.02em] text-zinc-950 dark:text-white">
                    {item.title}
                  </h2>
                  <p className="mt-0.5 text-[12.5px] leading-relaxed text-zinc-600 dark:text-zinc-400">
                    {item.desc}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Secondary Workspace Navigation Strip */}
        <section className="flex flex-wrap items-center gap-3 pt-1">
          <button
            type="button"
            onClick={() => setActiveView('sites')}
            className="inline-flex h-11 items-center gap-2 rounded-full border border-zinc-300 bg-white px-5 text-xs font-semibold text-zinc-900 transition-all duration-150 hover:border-zinc-400 active:scale-[0.97] dark:border-white/[0.12] dark:bg-[#0C0D12] dark:text-zinc-100 dark:hover:border-white/[0.26] whitespace-nowrap"
          >
            <LayoutGrid className="h-3.5 w-3.5 text-zinc-500 dark:text-zinc-400" aria-hidden="true" />
            <span>Manage Quick Sites</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveView('guide')}
            className="inline-flex h-11 items-center gap-2 rounded-full border border-zinc-300 bg-white px-5 text-xs font-semibold text-zinc-900 transition-all duration-150 hover:border-zinc-400 active:scale-[0.97] dark:border-white/[0.12] dark:bg-[#0C0D12] dark:text-zinc-100 dark:hover:border-white/[0.26] whitespace-nowrap"
          >
            <BookOpen className="h-3.5 w-3.5 text-zinc-500 dark:text-zinc-400" aria-hidden="true" />
            <span>GitHub Cloud Build Guide</span>
          </button>
        </section>
      </div>
    );

  return (
    <div className="tb-studio-canvas min-h-screen bg-[#F5F5F7] text-[#09090B] dark:bg-[#050507] dark:text-[#FAFAFA]">
      <Header
        appName={config.appName}
        activeView={activeView}
        onChangeView={setActiveView}
        onDownloadZip={handleDownloadZip}
        accentColor={config.accentColor}
        isExporting={isExporting}
      />

      {/* Responsive Desktop 2-Column Workspace / Mobile Single Column */}
      <main className="mx-auto max-w-[1440px] px-4 pb-24 pt-6 sm:px-6 md:pb-14 lg:px-8 lg:pt-9">
        <div className="grid grid-cols-1 items-start gap-9 lg:grid-cols-[410px_minmax(0,1fr)] xl:gap-12">
          {/* Interactive Mobile Browser Preview */}
          <div className={`${activeView !== 'browser' ? 'hidden lg:block' : 'block'} lg:sticky lg:top-24`}>
            <MobileBrowserFrame
              config={config}
              isDark={isDark}
              onToggleTheme={() => setIsDark((d) => !d)}
              homeTemplate={homeTemplate}
              onChangeHomeTemplate={(tpl) => {
                setHomeTemplate(tpl);
                showToast(
                  tpl === 'simple'
                    ? 'Simple Home template enabled'
                    : tpl === 'clean_grid'
                      ? 'Clean Grid template enabled'
                      : 'Accounts template enabled'
                );
              }}
              wallpaperId={wallpaperId}
              onChangeWallpaper={(wpId) => {
                setWallpaperId(wpId);
                showToast(wpId === 'none' ? 'Default solid background' : 'Wallpaper applied');
              }}
              tabs={tabs}
              activeTab={activeTab}
              accountGroups={accountGroups}
              quickSites={quickSites}
              bookmarks={bookmarks}
              history={history}
              onNavigate={handleNavigate}
              onBack={handleBack}
              onForward={handleForward}
              onReload={handleReload}
              onGoHome={handleGoHome}
              onCreateTab={handleCreateTab}
              onSwitchTab={(id) => setActiveTabId(id)}
              onCloseTab={handleCloseTab}
              onCloseAllTabs={handleCloseAllTabs}
              onToggleBookmark={handleToggleBookmark}
              onRemoveBookmark={handleRemoveBookmark}
              onClearHistory={() => {
                setHistory([]);
                showToast('History cleared');
              }}
              onToggleDesktopTab={() =>
                setTabs((prev) =>
                  prev.map((t) =>
                    t.id === activeTab.id ? { ...t, isDesktopMode: !t.isDesktopMode } : t
                  )
                )
              }
              onToggleAdBlock={() => {
                setConfig((prev) => ({ ...prev, adBlockEnabled: !prev.adBlockEnabled }));
                showToast(`Ad Shield ${!config.adBlockEnabled ? 'enabled' : 'disabled'}`);
              }}
              onTogglePopupBlock={() => {
                setConfig((prev) => ({ ...prev, popupBlockEnabled: !prev.popupBlockEnabled }));
                showToast(`Pop-up Blocker ${!config.popupBlockEnabled ? 'enabled' : 'disabled'}`);
              }}
              onToggleBackgroundPlay={() => {
                setConfig((prev) => ({ ...prev, backgroundPlayEnabled: !prev.backgroundPlayEnabled }));
                showToast(`Background Audio Play ${!config.backgroundPlayEnabled ? 'enabled' : 'disabled'}`);
              }}
              onOpenQuickSite={handleOpenQuickSite}
              onCreateSeparateAccountTab={() => {
                const label = nextAccountLabel();
                handleCreateTab('', false, undefined, `acct_${Date.now()}`, label);
              }}
              onQuickAddSite={(name, url, separateAccount, accountLabel, groupId) =>
                handleAddSite(name, url, 'Tools', config.accentColor, separateAccount, accountLabel, groupId)
              }
              onUpdateSite={handleUpdateSite}
              onRemoveSite={handleRemoveSite}
              onAddGroup={handleAddGroup}
              onUpdateGroup={handleUpdateGroup}
              onDeleteGroup={handleDeleteGroup}
              onMoveSiteInGroup={handleMoveSiteInGroup}
              onClearAllDefaults={handleClearAllDefaults}
              onRestoreDefaults={handleRestoreDefaults}
              appLockEnabled={appLock.enabled && Boolean(appLock.hash)}
              onSaveAppLockPattern={handleSaveAppLockPattern}
              onVerifyAppLockPattern={handleVerifyAppLockPattern}
              onClearAppLockPattern={handleClearAppLockPattern}
              extAppLockEnabled={extAppLock.enabled}
              lockedAppIds={extAppLock.lockedIds}
              onToggleExtAppLock={handleToggleExtAppLock}
              onToggleLockedAppId={handleToggleLockedAppId}
            />
          </div>

          {/* Right Studio Panel */}
          <div className="min-w-0">
            {desktopSidePanel}
          </div>
        </div>
      </main>

      {/* Mobile Bottom Navigation Bar (only on small screens, compact height <=15% viewport cap) */}
      <nav
        aria-label="Mobile workspace navigation"
        className="fixed bottom-0 left-0 right-0 z-40 grid h-14 grid-cols-4 border-t border-zinc-200 bg-white/90 backdrop-blur-xl md:hidden pb-safe dark:border-white/[0.08] dark:bg-[#050507]/90"
      >
        {[
          { id: 'browser' as StudioView, label: 'Browser', icon: Globe },
          { id: 'sites' as StudioView, label: 'Sites', icon: LayoutGrid },
          { id: 'studio' as StudioView, label: 'APK Code', icon: Code2 },
          { id: 'guide' as StudioView, label: 'Guide', icon: BookOpen },
        ].map((item) => {
          const Icon = item.icon;
          const active = activeView === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveView(item.id)}
              className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition-colors ${
                active ? 'text-zinc-950 dark:text-white' : 'text-zinc-500 dark:text-zinc-400'
              }`}
              style={active ? { color: config.accentColor } : undefined}
            >
              <Icon className="h-5 w-5" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Lightweight Toast Notification */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-20 left-1/2 z-50 -translate-x-1/2 rounded-full border border-white/10 bg-[#0C0D12] px-5 py-2.5 text-xs font-medium text-white shadow-2xl md:bottom-6"
        >
          {toast}
        </div>
      )}
    </div>
  );
}
