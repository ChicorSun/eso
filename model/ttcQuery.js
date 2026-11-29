import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import puppeteer from '../../../lib/puppeteer/puppeteer.js'
import { GUILD_LIST, HOT_ITEMS_LIST } from './ttcCatalog.js'

const DATA_DIR = path.resolve(process.cwd(), 'data/eso/custome_resources/ttc/data')
const CONFIG_DIR = path.resolve(process.cwd(), 'data/eso/custome_resources/ttc/config')
const CACHE_DIR = path.resolve(process.cwd(), 'data/eso/custome_resources/ttc/cache')
const ICON_DIR = path.resolve(process.cwd(), 'plugins/eso/resources/img/ttc')
const LOOKUP_FILE = path.join(DATA_DIR, 'ItemLookUpTable_ZH.lua')
const DEFAULT_SERVER_FILE = path.join(CONFIG_DIR, 'default.json')
const PLACE_FILE = path.join(DATA_DIR, 'place.json')

const SERVER = {
  NA: {
    key: 'NA',
    code: 'us',
    name: '美服',
    priceFile: path.join(DATA_DIR, 'PriceTableNA.json'),
    luaFile: path.join(DATA_DIR, 'PriceTableNA.lua'),
    zipFile: path.join(CACHE_DIR, 'PriceTableNA.zip'),
    downloadUrl: 'https://us.tamrieltradecentre.com/download/PriceTable'
  },
  EU: {
    key: 'EU',
    code: 'eu',
    name: '欧服',
    priceFile: path.join(DATA_DIR, 'PriceTableEU.json'),
    luaFile: path.join(DATA_DIR, 'PriceTableEU.lua'),
    zipFile: path.join(CACHE_DIR, 'PriceTableEU.zip'),
    downloadUrl: 'https://eu.tamrieltradecentre.com/download/PriceTable'
  }
}
const STALE_AFTER_MS = 2 * 24 * 3600 * 1000

const QUALITY = {
  '普通': 0, '白色': 0, '白': 0,
  '优良': 1, '绿色': 1, '绿': 1,
  '上乘': 2, '蓝色': 2, '蓝': 2,
  '史诗': 3, '紫色': 3, '紫': 3,
  '传说': 4, '金色': 4, '橙色': 4, '金': 4, '橙': 4
}

let lookupCache = null
const priceCache = new Map()

function defaultServerKey () {
  try {
    const config = JSON.parse(fs.readFileSync(DEFAULT_SERVER_FILE, 'utf8'))
    return config.server === 'EU' ? 'EU' : 'NA'
  } catch {
    return 'NA'
  }
}

function serverOf (value) {
  const text = String(value || '').trim().toUpperCase()
  if (['EU', '欧服'].includes(text)) return SERVER.EU
  if (['NA', 'US', '美服'].includes(text)) return SERVER.NA
  return SERVER[defaultServerKey()]
}

function parseLookup () {
  if (lookupCache) return lookupCache
  const byId = new Map()
  const entries = []
  if (fs.existsSync(LOOKUP_FILE)) {
    const content = fs.readFileSync(LOOKUP_FILE, 'utf8')
    const pattern = /\["([^"]+)"\]\s*=\s*\{([^}]+)\}/g
    let match
    while ((match = pattern.exec(content)) !== null) {
      const name = match[1]
      for (const idMatch of match[2].matchAll(/\[\d+\]\s*=\s*(\d+)/g)) {
        const id = idMatch[1]
        byId.set(id, name)
        entries.push({ id, name })
      }
    }
  }
  lookupCache = { byId, entries }
  return lookupCache
}

function loadPriceTable (server) {
  if (!priceCache.has(server.key)) {
    priceCache.set(server.key, (async () => {
      if (!fs.existsSync(server.priceFile)) throw new Error(`${server.name}价格表不存在，请先执行 #更新价格表`)
      const data = JSON.parse(await fs.promises.readFile(server.priceFile, 'utf8'))
      return {
        data,
        root: data.priceTable?.Data || data.priceTable || data.Data || data,
        timestamp: Number(data.TimeStamp || data.priceTable?.TimeStamp || 0)
      }
    })())
  }
  return priceCache.get(server.key)
}

function findItemData (root, itemId) {
  const queue = [root]
  while (queue.length) {
    const current = queue.shift()
    if (!current || typeof current !== 'object') continue
    if (current.Data && current.Data[String(itemId)]) return current.Data[String(itemId)]
    if (current[String(itemId)]) return current[String(itemId)]
    for (const [key, value] of Object.entries(current)) {
      if (key === String(itemId)) return value
      if (value && typeof value === 'object') queue.push(value)
    }
  }
  return null
}

function parseTraitPath (traitPath) {
  const parts = String(traitPath || '').split('|')
  const qualityMap = { '-1': '无', 0: '普通', 1: '优良', 2: '上乘', 3: '史诗', 4: '传说' }
  const traitMap = {
    '-1': '无', 0: '动力', 1: '充能', 2: '精准', 3: '注魔', 4: '防御',
    5: '训练', 6: '锋锐', 7: '决意', 8: '强韧', 9: '牢不可破',
    10: '加固', 11: '合身', 12: '鼓舞', 13: '神性', 14: '奈恩磨砺',
    15: '精巧', 16: '华丽', 17: '奥术', 18: '健康', 19: '强壮',
    20: '特殊', 21: '嗜血', 22: '和谐', 23: '保护', 24: '轻灵',
    25: '三位一体', 26: '好斗', 27: '增强', 28: '加强', 29: '聚焦',
    30: '多产', 31: '加速', 32: '破裂', 33: '舒缓', 34: '活力'
  }
  const levelNumber = Number.parseInt(parts[1], 10)
  return {
    quality: qualityMap[parts[0]] || '未知',
    level: Number.isFinite(levelNumber) ? (levelNumber > 50 ? `CP${levelNumber - 50}` : String(levelNumber)) : parts[1] || '未知',
    trait: traitMap[parts[2]] || '未知特质'
  }
}

function flattenPriceNode (node, traitPath) {
  const fields = {
    A: 'average', X: 'high', N: 'low', EC: 'listingCount', AC: 'totalItems',
    S: 'suggested', SA: 'salesAverage', SE: 'salesCount', SAC: 'salesTotal'
  }
  const result = { ...parseTraitPath(traitPath) }
  for (const [key, name] of Object.entries(fields)) {
    if (node[key] != null) result[name] = Number(node[key])
  }
  return result
}

function processPriceData (node, pathParts = []) {
  const out = []
  if (Array.isArray(node)) {
    node.forEach((item, index) => out.push(...processPriceData(item, [...pathParts, String(index)])))
  } else if (node && typeof node === 'object') {
    if (node.A !== undefined || node.X !== undefined || node.N !== undefined) {
      out.push(flattenPriceNode(node, pathParts.join('|')))
    } else {
      for (const [key, value] of Object.entries(node)) out.push(...processPriceData(value, [...pathParts, key]))
    }
  }
  return out
}

function formatTimestamp (seconds) {
  if (!seconds) return ''
  return new Date(Number(seconds) * 1000).toISOString()
}

function freshness (timestamp) {
  const ms = Number(timestamp) * 1000
  const ageMs = ms > 0 ? Date.now() - ms : Number.POSITIVE_INFINITY
  return {
    ageHours: Number.isFinite(ageMs) ? Number((ageMs / 3600000).toFixed(1)) : null,
    stale: !Number.isFinite(ageMs) || ageMs > STALE_AFTER_MS
  }
}

function parseLuaPriceTable (file) {
  const source = fs.readFileSync(file, 'utf8')
  const marker = source.indexOf('self.PriceTable')
  if (marker < 0) throw new Error('价格表中未找到 self.PriceTable')
  const start = source.indexOf('{', marker)
  if (start < 0) throw new Error('价格表数据缺少起始大括号')
  let depth = 1
  let end = start + 1
  while (end < source.length && depth > 0) {
    if (source[end] === '{') depth++
    else if (source[end] === '}') depth--
    end++
  }
  if (depth !== 0) throw new Error('价格表数据大括号不匹配')
  let body = source.slice(start, end)
  body = body.replace(/\[([^\]]+)\]/g, (_match, key) => {
    let value = key.trim()
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1)
    }
    return JSON.stringify(value)
  })
  body = body.replace(/--.*$/gm, '').replace(/=/g, ':').replace(/,(\s*[}\]])/g, '$1')
  const parsed = Function(`"use strict"; return (${body})`)()
  if (!parsed || typeof parsed !== 'object') throw new Error('价格表解析结果无效')
  return parsed
}

function itemMatchesById (query) {
  return /^\d+$/.test(String(query || '').trim())
}

class TTCQuery {
  async searchItem (query, limit = 30) {
    const needle = String(query || '').trim()
    if (!needle) throw new Error('请提供物品名称或物品 ID')
    const { byId, entries } = parseLookup()
    const max = Math.max(1, Math.min(Number(limit) || 30, 100))
    let matches
    if (itemMatchesById(needle)) {
      matches = [{ id: needle, name: byId.get(needle) || `物品ID: ${needle}`, exact: byId.has(needle) }]
    } else {
      const lower = needle.toLowerCase()
      matches = entries
        .filter(item => item.name.toLowerCase().includes(lower))
        .map(item => ({ ...item, exact: item.name.toLowerCase() === lower }))
        .sort((a, b) => Number(b.exact) - Number(a.exact))
    }
    const hotMap = new Map(HOT_ITEMS_LIST.map(item => [item.itemId, item]))
    return {
      query: needle,
      total: matches.length,
      items: matches.slice(0, max).map(item => {
        const hot = hotMap.get(item.id)
        const iconFile = hot?.icon || ''
        return {
          itemId: item.id,
          name: item.name,
          exact: item.exact,
          iconFile,
          iconPath: iconFile ? path.join(ICON_DIR, iconFile) : ''
        }
      })
    }
  }

  async price (query, serverInput) {
    const server = serverOf(serverInput)
    const table = await loadPriceTable(server)
    const lookup = parseLookup()
    let ids
    if (itemMatchesById(query)) {
      ids = [String(query).trim()]
    } else {
      const lower = String(query || '').trim().toLowerCase()
      const exact = lookup.entries.filter(item => item.name.toLowerCase() === lower)
      const fuzzy = lookup.entries.filter(item => item.name.toLowerCase().includes(lower))
      ids = [...new Set((exact.length ? exact : fuzzy).slice(0, 10).map(item => item.id))]
    }
    if (!ids.length || !String(query || '').trim()) throw new Error('没有找到匹配的 TTC 物品')
    const results = []
    for (const id of ids) {
      const raw = findItemData(table.root, id)
      if (!raw) continue
      const variants = processPriceData(raw)
      if (!variants.length) continue
      results.push({
        itemId: id,
        itemName: lookup.byId.get(id) || `物品ID: ${id}`,
        variants
      })
    }
    if (!results.length) throw new Error(`${server.name}价格表中没有该物品的可交易价格数据`)
    return {
      server: server.name,
      serverCode: server.key,
      dataTimestamp: formatTimestamp(table.timestamp),
      ...freshness(table.timestamp),
      results
    }
  }

  async hotItems (serverInput, limit = 30) {
    const server = serverOf(serverInput)
    const table = await loadPriceTable(server)
    const max = Math.max(1, Math.min(Number(limit) || 30, HOT_ITEMS_LIST.length))
    const items = []
    for (const hot of HOT_ITEMS_LIST) {
      const raw = findItemData(table.root, hot.itemId)
      if (!raw) continue
      const variants = processPriceData(raw)
      if (!variants.length) continue
      const best = variants[0]
      const turnover = (best.salesAverage || 0) * (best.salesTotal || 0)
      items.push({
        itemId: hot.itemId,
        itemName: hot.itemName,
        iconFile: hot.icon,
        iconPath: path.join(ICON_DIR, hot.icon),
        ...best,
        estimatedTurnover: turnover
      })
    }
    items.sort((a, b) => b.estimatedTurnover - a.estimatedTurnover)
    return {
      server: server.name,
      serverCode: server.key,
      dataTimestamp: formatTimestamp(table.timestamp),
      ...freshness(table.timestamp),
      total: items.length,
      items: items.slice(0, max)
    }
  }

  async update (serverInput, ctx) {
    const requested = String(serverInput || '').trim().toUpperCase()
    const servers = requested === 'BOTH' || requested === '全部'
      ? [SERVER.NA, SERVER.EU]
      : [serverOf(serverInput)]
    const results = []
    for (const server of servers) {
      let stale = true
      try {
        const current = await loadPriceTable(server)
        stale = freshness(current.timestamp).stale
      } catch {}
      if (stale && ctx?.e?.reply) await ctx.e.reply('价格表过旧，正在更新')
      fs.mkdirSync(CACHE_DIR, { recursive: true })
      const response = await fetch(server.downloadUrl, {
        headers: { 'user-agent': 'Mozilla/5.0 TRSS-ESO' },
        signal: AbortSignal.timeout(120000)
      })
      if (!response.ok) throw new Error(`${server.name}价格表下载失败：HTTP ${response.status}`)
      fs.writeFileSync(server.zipFile, Buffer.from(await response.arrayBuffer()))
      execFileSync('unzip', ['-o', server.zipFile, '-d', DATA_DIR], { stdio: 'pipe' })
      if (fs.existsSync(server.zipFile)) fs.unlinkSync(server.zipFile)
      const parsed = parseLuaPriceTable(server.luaFile)
      const timestamp = Number(parsed.TimeStamp || 0)
      const output = {
        TimeStamp: timestamp,
        metadata: {
          updateTime: new Date().toISOString(),
          server: server.name,
          serverCode: server.key,
          originalTimestamp: timestamp
        },
        priceTable: parsed
      }
      fs.writeFileSync(server.priceFile, JSON.stringify(output, null, 2))
      priceCache.delete(server.key)
      results.push({
        server: server.name,
        serverCode: server.key,
        updateTimestamp: formatTimestamp(timestamp),
        ageHours: 0,
        stale: false
      })
    }
    return { success: true, results }
  }

  async guildTraders (guild = '') {
    if (!fs.existsSync(PLACE_FILE)) {
      return { available: false, timestamp: '', guilds: [], expectedGuilds: GUILD_LIST }
    }
    const data = JSON.parse(fs.readFileSync(PLACE_FILE, 'utf8'))
    const locations = data.locations || {}
    const needle = String(guild || '').trim().toLowerCase()
    return {
      available: true,
      timestamp: formatTimestamp(Number(data.timestamp || 0) / 1000),
      guilds: Object.entries(locations)
        .filter(([name]) => !needle || name.toLowerCase().includes(needle))
        .map(([name, info]) => ({
          guild: name,
          location: info.location || '',
          locationCN: info.locationCN || '',
          locationEN: info.locationEN || '',
          lastSeen: info.lastSeen || '',
          timestamp: formatTimestamp(Number(info.timestamp || 0) / 1000)
        })),
      expectedGuilds: GUILD_LIST
    }
  }

  async listings ({ query, server: serverInput, quality = '', page = 1 } = {}) {
    const item = String(query || '').trim()
    if (!item) throw new Error('请提供要查询的物品名称或物品 ID')
    const server = serverOf(serverInput)
    const qualityId = quality === '' || quality == null
      ? null
      : Object.prototype.hasOwnProperty.call(QUALITY, String(quality))
        ? QUALITY[String(quality)]
        : (/^[0-4]$/.test(String(quality)) ? Number(quality) : null)
    const params = new URLSearchParams({
      ItemNamePattern: item,
      lang: 'zh-CN',
      SortBy: 'Price',
      Order: 'asc',
      page: String(Math.max(1, Number(page) || 1))
    })
    if (qualityId !== null) params.set('ItemQualityID', String(qualityId))
    const url = `https://${server.code}.tamrieltradecentre.com/pc/Trade/SearchResult?${params}`
    if (!puppeteer.browser) await puppeteer.browserInit()
    const browserPage = await puppeteer.browser.newPage()
    try {
      browserPage.setDefaultNavigationTimeout(30000)
      await browserPage.setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36')
      await browserPage.goto(url, { waitUntil: 'domcontentloaded' })
      for (let i = 0; i < 4; i++) {
        await new Promise(resolve => setTimeout(resolve, 2500))
        const count = await browserPage.evaluate(() => document.querySelectorAll('table.trade-list-table tbody tr, tr[data-bind*="TradeAsset"]').length)
        if (count) break
      }
      const result = await browserPage.evaluate(base => {
        const text = document.body.textContent || ''
        if (/验证码|captcha|Checking your browser/i.test(text)) return { captcha: true, records: [], totalPages: 1 }
        let rows = [...document.querySelectorAll('table.trade-list-table tbody tr')]
        if (!rows.length) rows = [...document.querySelectorAll('tr[data-bind*="TradeAsset"]')]
        if (!rows.length) rows = [...document.querySelectorAll('table tbody tr')]
        const records = rows.map(row => {
          const tds = row.querySelectorAll('td')
          const priceSpans = tds[3] ? [...tds[3].querySelectorAll('span')] : []
          const icon = [...(tds[0]?.querySelectorAll('img') || [])].find(img => img.src.includes('/Content/icons/'))
          const traitImage = [...row.querySelectorAll('img[data-original-title]')][0]
          return {
            item: row.querySelector('div[x-text="Name"]')?.textContent.trim() || '',
            level: row.querySelector('span[x-text="Level"]')?.textContent.trim() || '',
            player: row.querySelector('div[x-text="trade.PlayerID"]')?.textContent.trim() || '',
            location: [...row.querySelectorAll('button')].map(button => button.textContent.trim()).find(Boolean) || '',
            guild: row.querySelector('div[x-text="trade.GuildName"]')?.textContent.trim() || '',
            unitPrice: priceSpans[0]?.textContent.trim() || '',
            amount: priceSpans[1]?.textContent.trim() || '',
            totalPrice: priceSpans[2]?.textContent.trim() || '',
            lastSeen: tds[4]?.textContent.trim() || '',
            trait: traitImage?.getAttribute('data-original-title')?.replace(/\n/g, ' ').trim() || '',
            icon: icon ? (icon.src.startsWith('//') ? `https:${icon.src}` : icon.src) : ''
          }
        }).filter(record => record.item || record.unitPrice)
        let totalPages = 1
        for (const element of document.querySelectorAll('.pagination li a, .pager li a, nav ul li a')) {
          const number = Number.parseInt(element.textContent.trim(), 10)
          if (Number.isFinite(number)) totalPages = Math.max(totalPages, number)
        }
        return { captcha: false, records, totalPages }
      }, `https://${server.code}.tamrieltradecentre.com`)
      if (result.captcha) throw new Error('TTC 返回验证码，无法读取实时在售数据')
      return { server: server.name, serverCode: server.key, query: item, quality: qualityId, page: Number(page) || 1, ...result, sourceUrl: url }
    } finally {
      await browserPage.close().catch(() => {})
    }
  }
}

export default new TTCQuery()
