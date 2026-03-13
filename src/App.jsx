import { createElement, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Bell,
  BellOff,
  Boxes,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  History,
  LayoutDashboard,
  PauseCircle,
  PlayCircle,
  Search,
  Settings2,
  ShieldCheck,
  Target,
  TrendingUp,
  X,
} from 'lucide-react'
import './App.css'

const MARKET_FEE_RATE = 0.05
const TORN_REQUEST_LIMIT_PER_MIN = 60
const SAFE_REQUESTS_PER_MIN = 50
const DEFAULT_API_TEMPLATE =
  'https://api.torn.com/v2/market/{ITEM_ID}/itemmarket?key={API_KEY}'
const ITEMS_ENDPOINT_TEMPLATE = 'https://api.torn.com/torn/?selections=items&key={API_KEY}'
const ITEM_LINK_TEMPLATE =
  'https://www.torn.com/page.php?sid=ItemMarket#/market/view=search&itemID={ITEM_ID}'
const STORAGE_KEY = 'torn_sniper_user_preferences_v1'

const FALLBACK_ITEMS = [
  { id: 324, name: 'Bottle of Beer', category: 'Alcohol', marketValue: null },
  { id: 325, name: 'Bottle of Champagne', category: 'Alcohol', marketValue: null },
  { id: 386, name: 'Spray Paint: Red', category: 'Special', marketValue: null },
  { id: 387, name: 'Spray Paint: Black', category: 'Special', marketValue: null },
  { id: 388, name: 'Spray Paint: Blue', category: 'Special', marketValue: null },
  { id: 389, name: 'Spray Paint: Green', category: 'Special', marketValue: null },
  { id: 390, name: 'Spray Paint: Pink', category: 'Special', marketValue: null },
  { id: 391, name: 'Spray Paint: Purple', category: 'Special', marketValue: null },
  { id: 392, name: 'Spray Paint: White', category: 'Special', marketValue: null },
  { id: 393, name: 'Spray Paint: Orange', category: 'Special', marketValue: null },
]

const parseNumber = (value) => {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

const toArray = (value) => {
  if (Array.isArray(value)) {
    return value
  }
  if (value && typeof value === 'object') {
    return Object.values(value)
  }
  return []
}

const formatMoney = (value, fallback = 'N/A') => {
  if (!Number.isFinite(value)) {
    return fallback
  }
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 0,
  }).format(value)
}

const calculateNetProfit = (listingPrice, targetSellPrice) => {
  if (!Number.isFinite(listingPrice) || !Number.isFinite(targetSellPrice)) {
    return null
  }
  const netAfterFee = targetSellPrice * (1 - MARKET_FEE_RATE)
  return netAfterFee - listingPrice
}

const readStoredPreferences = () => {
  if (typeof window === 'undefined') {
    return null
  }

  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    return raw ? JSON.parse(raw) : null
  } catch {
    return null
  }
}

const extractMarketData = (response, itemId) => {
  const itemNode =
    response?.item ??
    response?.items?.[itemId] ??
    response?.itemmarket?.item ??
    response?.market?.item ??
    null

  const marketValue =
    parseNumber(itemNode?.market_value) ??
    parseNumber(itemNode?.marketValue) ??
    parseNumber(itemNode?.market_price) ??
    parseNumber(itemNode?.average_price) ??
    parseNumber(itemNode?.value) ??
    parseNumber(response?.market_value) ??
    parseNumber(response?.marketValue) ??
    parseNumber(response?.itemmarket?.market_value) ??
    parseNumber(response?.itemmarket?.marketValue) ??
    parseNumber(response?.itemmarket?.market_price) ??
    parseNumber(response?.itemmarket?.average_price) ??
    parseNumber(response?.itemmarket?.value)

  const listings =
    toArray(response?.itemmarket?.listings).length > 0
      ? toArray(response?.itemmarket?.listings)
      : toArray(response?.itemmarket).length > 0
        ? toArray(response?.itemmarket)
        : toArray(response?.listings).length > 0
          ? toArray(response?.listings)
          : toArray(response?.market?.listings)

  const normalizedListings = listings
    .map((listing, index) => {
      const price =
        parseNumber(listing?.cost) ??
        parseNumber(listing?.price) ??
        parseNumber(listing?.market_price)

      if (!Number.isFinite(price)) {
        return null
      }

      return {
        id:
          listing?.ID ??
          listing?.id ??
          listing?.listing_id ??
          listing?.listingId ??
          `listing-${index}`,
        price,
        quantity:
          parseNumber(listing?.quantity) ??
          parseNumber(listing?.amount) ??
          parseNumber(listing?.qty) ??
          1,
      }
    })
    .filter(Boolean)
    .sort((a, b) => a.price - b.price)

  return { marketValue, listings: normalizedListings }
}

const parseItemCatalog = (response) => {
  const rawItems = response?.items ?? response?.item ?? response
  const entries = rawItems && typeof rawItems === 'object' ? Object.entries(rawItems) : []

  return entries
    .map(([key, value]) => {
      const id = Number(key)
      if (!Number.isFinite(id)) {
        return null
      }
      return {
        id,
        name: value?.name ?? `Item ${id}`,
        category:
          value?.type ??
          value?.category ??
          value?.group ??
          value?.item_type ??
          'Uncategorized',
        marketValue:
          parseNumber(value?.market_value) ??
          parseNumber(value?.marketValue) ??
          parseNumber(value?.value) ??
          parseNumber(value?.price) ??
          null,
      }
    })
    .filter(Boolean)
    .sort((a, b) => a.name.localeCompare(b.name))
}

const Section = ({ title, icon, open, onToggle, right, children, className = '' }) => (
  <section className={`section-card ${className}`.trim()}>
    <button type="button" className="section-header" onClick={onToggle}>
      <div className="section-title">
        {icon ? createElement(icon, { size: 18 }) : null}
        <h2>{title}</h2>
      </div>
      <div className="section-right">
        {right}
        {open ? <ChevronDown size={18} /> : <ChevronRight size={18} />}
      </div>
    </button>
    {open && <div className="section-body">{children}</div>}
  </section>
)

function App() {
  const [apiTemplate, setApiTemplate] = useState(DEFAULT_API_TEMPLATE)
  const [apiKey, setApiKey] = useState('')
  const [pollSeconds, setPollSeconds] = useState(20)
  const [desiredProfit, setDesiredProfit] = useState(10000)
  const [search, setSearch] = useState('')
  const [isTracking, setIsTracking] = useState(false)
  const [selectedItems, setSelectedItems] = useState([])
  const [targetPrices, setTargetPrices] = useState({})
  const [marketState, setMarketState] = useState({})
  const [notificationStatus, setNotificationStatus] = useState(
    typeof Notification !== 'undefined' ? Notification.permission : 'unsupported',
  )
  const [activity, setActivity] = useState([])
  const [itemsCatalog, setItemsCatalog] = useState(FALLBACK_ITEMS)
  const [expandedCategories, setExpandedCategories] = useState({})
  const [isLoadingItems, setIsLoadingItems] = useState(false)
  const [itemsLoadError, setItemsLoadError] = useState('')
  const [hasLoadedItemsApi, setHasLoadedItemsApi] = useState(false)
  const [autoLoadAttempted, setAutoLoadAttempted] = useState(false)
  const [isSelectorOpen, setIsSelectorOpen] = useState(false)
  const [siteAlerts, setSiteAlerts] = useState([])
  const [liveAlert, setLiveAlert] = useState(null)
  const [notificationsEnabled, setNotificationsEnabled] = useState(true)
  const [showOnlyProfitable, setShowOnlyProfitable] = useState(true)
  const [openSections, setOpenSections] = useState({
    setup: true,
    products: true,
    tracker: true,
    alerts: true,
    activity: false,
  })

  const audioContextRef = useRef(null)
  const previousBestPriceRef = useRef({})
  const [nextRefreshInSeconds, setNextRefreshInSeconds] = useState(0)
  const [templates, setTemplates] = useState([])
  const [newTemplateName, setNewTemplateName] = useState('')

  useEffect(() => {
    const stored = readStoredPreferences()
    if (!stored) {
      return
    }

    if (typeof stored.apiTemplate === 'string') {
      setApiTemplate(stored.apiTemplate)
    }
    if (typeof stored.apiKey === 'string') {
      setApiKey(stored.apiKey)
    }
    if (Number.isFinite(stored.pollSeconds)) {
      setPollSeconds(stored.pollSeconds)
    }
    if (Number.isFinite(stored.desiredProfit)) {
      setDesiredProfit(stored.desiredProfit)
    }
    if (Array.isArray(stored.selectedItems)) {
      setSelectedItems(stored.selectedItems)
    }
    if (stored.targetPrices && typeof stored.targetPrices === 'object') {
      setTargetPrices(stored.targetPrices)
    }
    if (typeof stored.notificationsEnabled === 'boolean') {
      setNotificationsEnabled(stored.notificationsEnabled)
    }
    if (typeof stored.showOnlyProfitable === 'boolean') {
      setShowOnlyProfitable(stored.showOnlyProfitable)
    }
    if (stored.openSections && typeof stored.openSections === 'object') {
      setOpenSections((prev) => ({ ...prev, ...stored.openSections }))
    }
    if (Array.isArray(stored.templates)) {
      setTemplates(stored.templates)
    }
  }, [])

  useEffect(() => {
    if (typeof window === 'undefined') {
      return
    }

    const data = {
      apiTemplate,
      apiKey,
      pollSeconds,
      desiredProfit,
      selectedItems,
      targetPrices,
      notificationsEnabled,
      showOnlyProfitable,
      openSections,
      templates,
    }

    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(data))
  }, [
    apiTemplate,
    apiKey,
    desiredProfit,
    notificationsEnabled,
    openSections,
    pollSeconds,
    selectedItems,
    showOnlyProfitable,
    targetPrices,
    templates,
  ])

  const pushActivity = useCallback((message, link = null) => {
    setActivity((prev) => [
      {
        id: crypto.randomUUID(),
        createdAt: new Date().toLocaleTimeString(),
        createdAtMs: Date.now(),
        message,
        link,
      },
      ...prev.slice(0, 99),
    ])
  }, [])

  const sortedSiteAlerts = useMemo(
    () =>
      [...siteAlerts].sort(
        (a, b) => (b.createdAtMs ?? 0) - (a.createdAtMs ?? 0) || b.createdAt.localeCompare(a.createdAt),
      ),
    [siteAlerts],
  )

  const sortedActivity = useMemo(
    () =>
      [...activity].sort(
        (a, b) => (b.createdAtMs ?? 0) - (a.createdAtMs ?? 0) || b.createdAt.localeCompare(a.createdAt),
      ),
    [activity],
  )

  const groupedFilteredItems = useMemo(() => {
    const term = search.trim().toLowerCase()
    const grouped = new Map()

    itemsCatalog.forEach((item) => {
      const matches =
        !term || `${item.id} ${item.name} ${item.category}`.toLowerCase().includes(term)
      if (!matches) {
        return
      }
      if (!grouped.has(item.category)) {
        grouped.set(item.category, [])
      }
      grouped.get(item.category).push(item)
    })

    return Array.from(grouped.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([category, items]) => ({
        category,
        items: items.sort((x, y) => x.name.localeCompare(y.name)),
      }))
  }, [itemsCatalog, search])

  const filteredItemCount = useMemo(
    () => groupedFilteredItems.reduce((count, group) => count + group.items.length, 0),
    [groupedFilteredItems],
  )

  const selectedItemObjects = useMemo(() => {
    const selectedSet = new Set(selectedItems)
    return itemsCatalog.filter((item) => selectedSet.has(item.id))
  }, [itemsCatalog, selectedItems])

  const totalMatching = useMemo(
    () =>
      selectedItemObjects.reduce((count, item) => {
        const value = marketState[item.id]?.matchingListings?.length ?? 0
        return count + value
      }, 0),
    [marketState, selectedItemObjects],
  )

  const visibleTrackedItems = useMemo(() => {
    if (!showOnlyProfitable) {
      return selectedItemObjects
    }
    return selectedItemObjects.filter(
      (item) => (marketState[item.id]?.matchingListings?.length ?? 0) > 0,
    )
  }, [marketState, selectedItemObjects, showOnlyProfitable])

  const ensureCategoryExpansion = useCallback((items) => {
    setExpandedCategories((prev) => {
      const next = { ...prev }
      items.forEach((item) => {
        if (typeof next[item.category] === 'undefined') {
          next[item.category] = true
        }
      })
      return next
    })
  }, [])

  const ensureAudioContext = useCallback(async () => {
    if (typeof window === 'undefined') {
      return null
    }

    const AudioContextClass = window.AudioContext || window.webkitAudioContext
    if (!AudioContextClass) {
      return null
    }

    if (!audioContextRef.current) {
      audioContextRef.current = new AudioContextClass()
    }

    const ctx = audioContextRef.current
    if (ctx.state === 'suspended') {
      try {
        await ctx.resume()
      } catch {
        return null
      }
    }

    return ctx
  }, [])

  const playNotifySound = useCallback(async () => {
    const ctx = await ensureAudioContext()
    if (!ctx) {
      return
    }

    const now = ctx.currentTime
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()

    osc.type = 'triangle'
    osc.frequency.setValueAtTime(880, now)
    osc.frequency.exponentialRampToValueAtTime(660, now + 0.18)
    gain.gain.setValueAtTime(0.001, now)
    gain.gain.exponentialRampToValueAtTime(0.25, now + 0.02)
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22)

    osc.connect(gain)
    gain.connect(ctx.destination)
    osc.start(now)
    osc.stop(now + 0.25)
  }, [ensureAudioContext])

  const requestNotificationPermission = useCallback(async () => {
    if (typeof Notification === 'undefined') {
      setNotificationStatus('unsupported')
      pushActivity('Browser notifications are not supported in this browser.')
      return
    }
    const permission = await Notification.requestPermission()
    setNotificationStatus(permission)
    pushActivity(
      permission === 'granted'
        ? 'Browser notifications enabled.'
        : 'Browser notifications not granted.',
    )
  }, [pushActivity])

  const buildApiUrl = useCallback(
    (itemId) =>
      apiTemplate
        .replaceAll('{ITEM_ID}', String(itemId))
        .replaceAll('{API_KEY}', encodeURIComponent(apiKey)),
    [apiKey, apiTemplate],
  )

  const buildItemsApiUrl = useCallback(
    () => ITEMS_ENDPOINT_TEMPLATE.replaceAll('{API_KEY}', encodeURIComponent(apiKey)),
    [apiKey],
  )

  const buildItemMarketLink = useCallback(
    (itemId) => ITEM_LINK_TEMPLATE.replaceAll('{ITEM_ID}', String(itemId)),
    [],
  )

  const toggleSection = (key) => {
    setOpenSections((prev) => ({ ...prev, [key]: !prev[key] }))
  }

  const dismissAlert = (alertId) => {
    setSiteAlerts((prev) => prev.filter((alert) => alert.id !== alertId))
    setLiveAlert((prev) => (prev?.id === alertId ? null : prev))
  }

  const pushSiteAlert = useCallback((alert) => {
    setLiveAlert(alert)
    setSiteAlerts((prev) => [alert, ...prev].slice(0, 80))
  }, [])

  const saveCurrentTemplate = () => {
    if (selectedItems.length === 0) {
      pushActivity('Cannot save template: no products selected.')
      return
    }
    const name = newTemplateName.trim() || `Template ${new Date().toLocaleTimeString()}`
    const id = crypto.randomUUID()
    const template = {
      id,
      name,
      items: selectedItems,
      targetPrices,
    }
    setTemplates((prev) => [...prev, template])
    setNewTemplateName('')
    pushActivity(`Saved template "${name}" with ${selectedItems.length} products.`)
  }

  const applySavedTemplate = (templateId) => {
    const template = templates.find((entry) => entry.id === templateId)
    if (!template) {
      return
    }
    setSelectedItems(template.items || [])
    setTargetPrices(template.targetPrices || {})
    pushActivity(`Loaded template "${template.name}" with ${template.items?.length ?? 0} products.`)
  }

  const deleteTemplate = (templateId) => {
    const template = templates.find((entry) => entry.id === templateId)
    setTemplates((prev) => prev.filter((entry) => entry.id !== templateId))
    if (template) {
      pushActivity(`Deleted template "${template.name}".`)
    }
  }

  const applyProductTemplate = (templateType) => {
    const categoryIncludes = (item, terms) => {
      const category = (item.category || '').toLowerCase()
      return terms.some((term) => category.includes(term))
    }

    const miscCategoryTerms = [
      'misc',
      'miscellaneous',
      'special',
      'general',
      'other',
      'junk',
      'supply',
    ]
    const medicalCategoryTerms = [
      'medical',
      'drug',
      'booster',
      'blood',
      'needle',
      'first aid',
      'pharma',
    ]

    const miscIds = itemsCatalog
      .filter((item) => categoryIncludes(item, miscCategoryTerms))
      .map((item) => item.id)
    const medicalIds = itemsCatalog
      .filter((item) => categoryIncludes(item, medicalCategoryTerms))
      .map((item) => item.id)

    let templateIds = []
    if (templateType === 'misc') {
      templateIds = miscIds
    } else if (templateType === 'medical') {
      templateIds = medicalIds
    } else if (templateType === 'hybrid') {
      const scored = itemsCatalog
        .map((item) => {
          const listings = marketState[item.id]?.listings ?? []
          if (listings.length < 3) {
            return null
          }

          const prices = listings.map((listing) => listing.price).filter(Number.isFinite)
          if (prices.length < 3) {
            return null
          }

          const min = Math.min(...prices)
          const max = Math.max(...prices)
          const avg = prices.reduce((sum, price) => sum + price, 0) / prices.length
          if (!Number.isFinite(avg) || avg <= 0) {
            return null
          }

          const dipScore = ((max - min) / avg) * 100 + Math.min(prices.length, 30) * 0.35
          return { id: item.id, score: dipScore }
        })
        .filter(Boolean)
        .sort((a, b) => b.score - a.score)
        .slice(0, 60)
        .map((entry) => entry.id)

      const base = [...new Set([...miscIds, ...medicalIds])]
      templateIds = [...new Set([...scored, ...base])].slice(0, 120)
    }

    if (templateIds.length === 0) {
      pushActivity(
        `Template ${templateType.toUpperCase()} selected 0 items. Load full item catalog first, then try again.`,
      )
      return
    }

    setSelectedItems(templateIds)
    setIsSelectorOpen(false)
    pushActivity(`Applied ${templateType.toUpperCase()} product template (${templateIds.length} items).`)
  }

  const loadAllItems = useCallback(async () => {
    if (!apiKey.trim()) {
      setItemsLoadError('Enter your API key first to load all items.')
      return
    }

    setIsLoadingItems(true)
    setItemsLoadError('')
    try {
      const response = await fetch(buildItemsApiUrl())
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`)
      }
      const data = await response.json()
      const parsed = parseItemCatalog(data)
      if (parsed.length === 0) {
        throw new Error('No items returned by endpoint.')
      }
      setItemsCatalog(parsed)
      setHasLoadedItemsApi(true)
      ensureCategoryExpansion(parsed)
      pushActivity(`Loaded ${parsed.length} items from API.`)
    } catch (error) {
      setItemsLoadError(error.message)
      pushActivity(`Failed to load full item catalog: ${error.message}`)
    } finally {
      setIsLoadingItems(false)
    }
  }, [apiKey, buildItemsApiUrl, ensureCategoryExpansion, pushActivity])

  useEffect(() => {
    ensureCategoryExpansion(FALLBACK_ITEMS)
  }, [ensureCategoryExpansion])

  useEffect(() => {
    if (!apiKey.trim() || autoLoadAttempted) {
      return
    }
    setAutoLoadAttempted(true)
    loadAllItems()
  }, [apiKey, autoLoadAttempted, loadAllItems])

  const trackAlerts = useCallback(
    (item, rows, targetPrice) => {
      if (rows.length === 0) {
        return
      }

      const productLink = buildItemMarketLink(item.id)
      if (notificationsEnabled) {
        void playNotifySound()
      }

      rows.forEach((row) => {
        pushSiteAlert({
          id: crypto.randomUUID(),
          createdAt: new Date().toLocaleTimeString(),
          createdAtMs: Date.now(),
          itemId: item.id,
          itemName: item.name,
          listingPrice: row.price,
          previousListingPrice: row.previousPrice ?? null,
          priceDrop: row.priceDrop ?? null,
          targetPrice,
          netProfit: row.netProfit,
          link: productLink,
        })
      })

      if (notificationsEnabled && notificationStatus === 'granted') {
        const best = rows[0]
        new Notification(`TORN hit: ${item.name}`, {
          body: `Buy ${formatMoney(best.price)} | Prev ${formatMoney(
            best.previousPrice,
            'N/A',
          )} | Sell ${formatMoney(
            targetPrice,
            'N/A',
          )} | Profit ${formatMoney(best.netProfit)}`,
        })
      }

      pushActivity(
        `${item.name}: ${rows.length} profitable listing change(s) detected from last fetch.`,
        productLink,
      )
    },
    [
      buildItemMarketLink,
      notificationStatus,
      notificationsEnabled,
      playNotifySound,
      pushActivity,
      pushSiteAlert,
    ],
  )

  const fetchItemMarket = useCallback(
    async (item) => {
      const targetPriceOverride = parseNumber(targetPrices[item.id]) ?? null

      setMarketState((prev) => ({
        ...prev,
        [item.id]: { ...prev[item.id], loading: true, error: null },
      }))

      try {
        const response = await fetch(buildApiUrl(item.id))
        if (!response.ok) {
          throw new Error(`HTTP ${response.status}`)
        }

        const data = await response.json()
        const { listings, marketValue } = extractMarketData(data, item.id)
        const resolvedMarketValue =
          marketValue ??
          parseNumber(item?.marketValue) ??
          parseNumber(item?.value) ??
          null

        const targetSellPrice = Number.isFinite(targetPriceOverride)
          ? targetPriceOverride
          : resolvedMarketValue

        const enrichedListings = listings.map((listing) => ({
          ...listing,
          netProfit: calculateNetProfit(listing.price, targetSellPrice),
        }))

        const profitableListings = enrichedListings
          .filter((listing) => Number.isFinite(listing.netProfit))
          .filter((listing) => listing.netProfit >= desiredProfit)

        const currentBest = enrichedListings[0]
        const previousBestPrice = previousBestPriceRef.current[item.id]

        const isProfitableNow =
          Number.isFinite(currentBest?.netProfit) &&
          currentBest.netProfit >= desiredProfit

        let shouldAlert = false
        if (!Number.isFinite(previousBestPrice)) {
          shouldAlert = isProfitableNow
        } else {
          shouldAlert =
            isProfitableNow &&
            Number.isFinite(currentBest?.price) &&
            currentBest.price < previousBestPrice
        }

        const alertRows = shouldAlert
          ? [
              {
                ...currentBest,
                previousPrice: Number.isFinite(previousBestPrice)
                  ? previousBestPrice
                  : null,
                priceDrop:
                  Number.isFinite(previousBestPrice) && Number.isFinite(currentBest?.price)
                    ? previousBestPrice - currentBest.price
                    : null,
              },
            ]
          : []

        setMarketState((prev) => ({
          ...prev,
          [item.id]: {
            loading: false,
            error: null,
            lastUpdated: new Date().toLocaleTimeString(),
            listings: enrichedListings,
            marketValue: resolvedMarketValue,
            targetPrice: targetSellPrice,
            matchingListings: profitableListings,
          },
        }))

        if (alertRows.length > 0) {
          trackAlerts(item, alertRows, targetSellPrice)
        }

        previousBestPriceRef.current[item.id] = Number.isFinite(currentBest?.price)
          ? currentBest.price
          : previousBestPrice
      } catch (error) {
        setMarketState((prev) => ({
          ...prev,
          [item.id]: { ...prev[item.id], loading: false, error: error.message },
        }))
      }
    },
    [buildApiUrl, desiredProfit, targetPrices, trackAlerts],
  )

  const { effectivePollSeconds, estimatedRequestsPerMinute } = useMemo(() => {
    if (selectedItemObjects.length === 0 || pollSeconds <= 0) {
      return {
        effectivePollSeconds: Math.max(pollSeconds, 5),
        estimatedRequestsPerMinute: 0,
      }
    }

    const minPollSecondsForLimit = Math.ceil(
      (selectedItemObjects.length * 60) / SAFE_REQUESTS_PER_MIN,
    )

    const effective = Math.max(pollSeconds, minPollSecondsForLimit, 5)
    const estRpmEffective =
      (selectedItemObjects.length * 60) / Math.max(effective, 1)

    return {
      effectivePollSeconds: effective,
      estimatedRequestsPerMinute: estRpmEffective,
    }
  }, [pollSeconds, selectedItemObjects.length])

  useEffect(() => {
    if (!isTracking || selectedItemObjects.length === 0) {
      setNextRefreshInSeconds(0)
      return undefined
    }

    let stopped = false
    let nextRunAt = Date.now()

    const runCycle = async () => {
      if (stopped) {
        return
      }
      await Promise.all(selectedItemObjects.map((item) => fetchItemMarket(item)))
      nextRunAt = Date.now() + Math.max(5, effectivePollSeconds) * 1000
    }

    runCycle()
    const pollTimer = setInterval(runCycle, Math.max(5, effectivePollSeconds) * 1000)
    const countdownTimer = setInterval(() => {
      const remainingMs = nextRunAt - Date.now()
      const remainingSeconds = Math.max(0, Math.ceil(remainingMs / 1000))
      setNextRefreshInSeconds(remainingSeconds)
    }, 1000)

    return () => {
      stopped = true
      clearInterval(pollTimer)
      clearInterval(countdownTimer)
    }
  }, [effectivePollSeconds, fetchItemMarket, isTracking, selectedItemObjects])

  const toggleItem = (itemId) => {
    setSelectedItems((prev) =>
      prev.includes(itemId) ? prev.filter((id) => id !== itemId) : [...prev, itemId],
    )
  }

  const toggleCategory = (category) => {
    setExpandedCategories((prev) => ({ ...prev, [category]: !prev[category] }))
  }

  const expandAllCategories = (expanded) => {
    setExpandedCategories((prev) => {
      const next = { ...prev }
      groupedFilteredItems.forEach((group) => {
        next[group.category] = expanded
      })
      return next
    })
  }

  const trackerReady = selectedItems.length > 0 && apiTemplate.trim().length > 0

  return (
    <main className="app">
      <header className="hero">
        <div className="hero-copy">
          <h1>TORN Market Sniper</h1>
          <p>
            Fee-aware tracker with in-website alerts. All items load automatically
            once your API key is entered.
          </p>
        </div>
        <div className="hero-actions">
          <button
            type="button"
            className="ghost"
            onClick={() => {
              void ensureAudioContext()
              void requestNotificationPermission()
            }}
          >
            <Bell size={16} /> Notifications: {notificationStatus}
          </button>
          <button
            type="button"
            className={notificationsEnabled ? 'ghost' : 'danger'}
            onClick={() => {
              void ensureAudioContext()
              setNotificationsEnabled((prev) => !prev)
            }}
          >
            {notificationsEnabled ? <Bell size={16} /> : <BellOff size={16} />}
            {notificationsEnabled ? 'Alerts ON' : 'Alerts OFF'}
          </button>
          <button type="button" className="ghost" onClick={loadAllItems} disabled={isLoadingItems}>
            <Boxes size={16} /> {isLoadingItems ? 'Loading Items...' : 'Reload Item Catalog'}
          </button>
        <button
            type="button"
            className={isTracking ? 'danger' : 'success'}
            disabled={!trackerReady}
            onClick={() => {
              void ensureAudioContext()
              setIsTracking((value) => !value)
            }}
          >
            {isTracking ? <PauseCircle size={16} /> : <PlayCircle size={16} />}
            {isTracking ? 'Stop Tracking' : 'Start Tracking'}
        </button>
        </div>
      </header>

      <section className="stats-grid">
        <article className="metric">
          <Target size={18} />
          <div>
            <span>Selected Products</span>
            <strong>{selectedItems.length}</strong>
          </div>
        </article>
        <article className="metric">
          <ShieldCheck size={18} />
          <div>
            <span>Tracking Status</span>
            <strong>{isTracking ? 'Active' : 'Stopped'}</strong>
          </div>
        </article>
        <article className="metric">
          <TrendingUp size={18} />
          <div>
            <span>Opportunities</span>
            <strong>{totalMatching}</strong>
          </div>
        </article>
      </section>

      {liveAlert && (
        <section className="alert-strip">
          <div className="alert-strip-title">
            <Bell size={16} /> Live Website Alerts
          </div>
          <div className="alert-inline-list">
            <article key={liveAlert.id} className="alert-pill">
              <p>
                <strong>{liveAlert.itemName}</strong> | Prev{' '}
                {formatMoney(liveAlert.previousListingPrice, 'N/A')} | Buy{' '}
                {formatMoney(liveAlert.listingPrice)} | Sell{' '}
                {formatMoney(liveAlert.targetPrice, 'N/A')} | Profit{' '}
                {formatMoney(liveAlert.netProfit)}
              </p>
              <a href={liveAlert.link} target="_blank" rel="noreferrer">
                Open <ExternalLink size={14} />
              </a>
              <button
                type="button"
                onClick={() => dismissAlert(liveAlert.id)}
                aria-label="Dismiss alert"
              >
                <X size={14} />
              </button>
            </article>
          </div>
        </section>
      )}

      <div className="bento-grid">
        <Section
          title="Setup"
          icon={Settings2}
          open={openSections.setup}
          onToggle={() => toggleSection('setup')}
          className="bento-setup"
        >
          <div className="form-grid">
            <label>
              <span>Market API URL Template</span>
              <input
                type="text"
                value={apiTemplate}
                onChange={(event) => setApiTemplate(event.target.value)}
              />
            </label>
            <label>
              <span>API Key</span>
              <input
                type="password"
                value={apiKey}
                onChange={(event) => setApiKey(event.target.value)}
                placeholder="Your Torn API key"
              />
            </label>
            <label>
              <span>Poll Interval (seconds)</span>
              <input
                type="number"
                min="5"
                value={pollSeconds}
                onChange={(event) => setPollSeconds(Number(event.target.value) || 5)}
              />
            </label>
            <label>
              <span>Minimum Net Profit (after 5% fee)</span>
              <input
                type="number"
                min="0"
                value={desiredProfit}
                onChange={(event) => setDesiredProfit(Number(event.target.value) || 0)}
              />
            </label>
        </div>
          <p className="muted">
            Item catalog and product links are automatic now. You usually only need your API key.
          </p>
          <p className="muted">
            Estimated market calls: ~
            {estimatedRequestsPerMinute.toFixed(1)} req/min (safe target &lt;=
            {` ${SAFE_REQUESTS_PER_MIN}`} of Torn&apos;s {TORN_REQUEST_LIMIT_PER_MIN}/min limit).
            Effective poll interval: {effectivePollSeconds}s. Next refresh in:{' '}
            {nextRefreshInSeconds}s.
          </p>
          {itemsLoadError && <p className="error-text">Items load error: {itemsLoadError}</p>}
        </Section>

        <Section
          title="Target Products"
          icon={Boxes}
          open={openSections.products}
          onToggle={() => toggleSection('products')}
          right={<span className="chip">{selectedItems.length} selected</span>}
          className={`bento-products ${
            selectedItems.length === 0 && !isTracking ? 'needs-selection' : ''
          }`}
        >
          <div className="row">
            <button type="button" onClick={() => setIsSelectorOpen(true)}>
              <Search size={16} />
              Open Product Selector
            </button>
            <p className="muted">
              {itemsCatalog.length} loaded {hasLoadedItemsApi ? '(from API)' : '(fallback list)'}
            </p>
          </div>

          <div className="row template-row">
            <input
              type="text"
              placeholder="Template name"
              value={newTemplateName}
              onChange={(event) => setNewTemplateName(event.target.value)}
            />
            <button type="button" onClick={saveCurrentTemplate}>
              Save Template
            </button>
            {templates.length > 0 && (
              <>
                <select
                  className="template-select"
                  onChange={(event) => {
                    const value = event.target.value
                    if (value) {
                      applySavedTemplate(value)
                    }
                  }}
                  defaultValue=""
                >
                  <option value="" disabled>
                    Load template…
                  </option>
                  {templates.map((template) => (
                    <option key={template.id} value={template.id}>
                      {template.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => {
                    if (templates.length > 0) {
                      deleteTemplate(templates[templates.length - 1].id)
                    }
                  }}
                >
                  Delete Last Template
                </button>
              </>
            )}
          </div>
        </Section>

        <Section
          title="Tracked Listings"
          icon={LayoutDashboard}
          open={openSections.tracker}
          onToggle={() => toggleSection('tracker')}
          className="bento-tracker"
        >
          <div className="row">
            <label className="switch">
              <input
                type="checkbox"
                checked={showOnlyProfitable}
                onChange={(event) => setShowOnlyProfitable(event.target.checked)}
              />
              Show only profitable items
            </label>
          </div>
          {selectedItemObjects.length === 0 && <p className="muted">Select items to start tracking.</p>}
          {visibleTrackedItems.length === 0 && selectedItemObjects.length > 0 && (
            <p className="muted">No items currently match your profit target.</p>
          )}
          <div className="listing-grid">
            {visibleTrackedItems.map((item) => {
              const state = marketState[item.id] || {}
              const best = state.listings?.[0]
              const bestNet = calculateNetProfit(best?.price, state.targetPrice)
              return (
                <article key={item.id} className="listing-card">
                  <div className="listing-head">
                    <h3>{item.name}</h3>
                    <span className={state.error ? 'badge bad' : 'badge'}>
                      {state.loading ? 'Loading' : state.error ? 'Error' : 'OK'}
                    </span>
                  </div>
                  <p>Market: {formatMoney(state.marketValue, 'Unavailable')}</p>
                  <p>Target Sell: {formatMoney(state.targetPrice, 'Unavailable')}</p>
                  <p>Best Listing: {best ? `${formatMoney(best.price)} (x${best.quantity})` : 'No listings'}</p>
                  <p>Best Net: {formatMoney(bestNet, 'Unavailable')}</p>
                  <p>Matches: {state.matchingListings?.length || 0}</p>
                  <p className="small">Updated: {state.lastUpdated || 'Not yet'}</p>
                  <a href={buildItemMarketLink(item.id)} target="_blank" rel="noreferrer">
                    Open Market <ExternalLink size={14} />
                  </a>
                </article>
              )
            })}
          </div>
        </Section>

        <Section
          title="Alert History"
          icon={Bell}
          open={openSections.alerts}
          onToggle={() => toggleSection('alerts')}
          right={<span className="chip">{sortedSiteAlerts.length}</span>}
          className="bento-alerts"
        >
          <div className="row">
            <button type="button" onClick={() => setSiteAlerts([])}>
              Clear Alerts
            </button>
          </div>
          {sortedSiteAlerts.length === 0 && <p className="muted">Website alerts will appear here.</p>}
          <ul className="feed">
            {sortedSiteAlerts.map((alert) => (
              <li key={alert.id}>
                <div>
                  <strong>{alert.itemName}</strong> | Buy {formatMoney(alert.listingPrice)} | Sell{' '}
                  {formatMoney(alert.targetPrice, 'N/A')} | Profit {formatMoney(alert.netProfit)}
                  {Number.isFinite(alert.previousListingPrice) && (
                    <> | Prev {formatMoney(alert.previousListingPrice, 'N/A')}</>
                  )}
                </div>
                <small>{alert.createdAt}</small>
                <div className="feed-actions">
                  <a href={alert.link} target="_blank" rel="noreferrer">
                    Open Product <ExternalLink size={14} />
                  </a>
                  <button type="button" onClick={() => dismissAlert(alert.id)}>
                    <X size={14} /> Dismiss
                  </button>
                </div>
            </li>
            ))}
          </ul>
        </Section>

        <Section
          title="Activity Log"
          icon={History}
          open={openSections.activity}
          onToggle={() => toggleSection('activity')}
          className="bento-activity"
        >
          {sortedActivity.length === 0 && <p className="muted">No activity yet.</p>}
          <ul className="feed">
            {sortedActivity.map((entry) => (
              <li key={entry.id}>
                <div>{entry.message}</div>
                <small>{entry.createdAt}</small>
                {entry.link && (
                  <div className="feed-actions">
                    <a href={entry.link} target="_blank" rel="noreferrer">
                      Open Product <ExternalLink size={14} />
                    </a>
                  </div>
                )}
            </li>
            ))}
          </ul>
        </Section>
      </div>

      {isSelectorOpen && (
        <div className="modal-backdrop" role="presentation" onClick={() => setIsSelectorOpen(false)}>
          <section
            className="modal-panel"
            role="dialog"
            aria-modal="true"
            aria-label="Target product selector"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="modal-head">
              <h3>Select Target Products</h3>
              <button type="button" onClick={() => setIsSelectorOpen(false)}>
                <X size={16} /> Close
              </button>
            </div>

            <label className="search-box">
              <Search size={16} />
              <input
                type="text"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search item, id, or category"
              />
            </label>

            <div className="row">
              <button type="button" onClick={() => expandAllCategories(true)}>
                Expand All
              </button>
              <button type="button" onClick={() => expandAllCategories(false)}>
                Collapse All
              </button>
              <button type="button" onClick={() => setSelectedItems([])}>
                Unselect All
              </button>
              <button type="button" onClick={() => applyProductTemplate('misc')}>
                Template: Miscellaneous
              </button>
              <button type="button" onClick={() => applyProductTemplate('medical')}>
                Template: Medical
              </button>
              <button type="button" onClick={() => applyProductTemplate('hybrid')}>
                Template: Hybrid Dips
              </button>
              <p className="muted">
                Showing {filteredItemCount} item(s)
              </p>
            </div>

            {filteredItemCount === 0 && (
              <p className="muted">No items match your search. Try a different keyword.</p>
            )}

            <div className="modal-scroll">
              {groupedFilteredItems.map((group) => {
                const isExpanded = expandedCategories[group.category] ?? true
                const selectedInCategory = group.items.filter((item) =>
                  selectedItems.includes(item.id),
                ).length

                return (
                  <article key={group.category} className="category-card">
                    <button
                      type="button"
                      className="category-header"
                      onClick={() => toggleCategory(group.category)}
                    >
                      {isExpanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                      <span>{group.category}</span>
                      <small>
                        {selectedInCategory}/{group.items.length}
                      </small>
                    </button>

                    {isExpanded && (
                      <div className="product-grid">
                        {group.items.map((item) => {
                          const selected = selectedItems.includes(item.id)
                          return (
                            <article key={item.id} className={`product-item ${selected ? 'selected' : ''}`}>
                              <label>
                                <input
                                  type="checkbox"
                                  checked={selected}
                                  onChange={() => toggleItem(item.id)}
                                />
                                <span>{item.name}</span>
                                <small>ID: {item.id}</small>
                              </label>
                              {selected && (
                                <input
                                  className="inline-target"
                                  type="number"
                                  min="0"
                                  value={targetPrices[item.id] ?? ''}
                                  onChange={(event) =>
                                    setTargetPrices((prev) => ({
                                      ...prev,
                                      [item.id]: event.target.value,
                                    }))
                                  }
                                  placeholder="Optional target sell price"
                                />
                              )}
                            </article>
                          )
                        })}
                      </div>
                    )}
                  </article>
                )
              })}
            </div>
          </section>
        </div>
      )}
      <footer className="footer-credit">Tracker Created by HyxChan. Lezgo PAC</footer>
    </main>
  )
}

export default App
