// ============================================================
// weather.ts — 天气查询（免 API Key，用 open-meteo）
// ============================================================
import type { ToolDef } from '../types.js'

const WMO_CODES: Record<number, string> = {
  0: '晴天', 1: '大部晴朗', 2: '局部多云', 3: '多云',
  45: '雾', 48: '霜雾', 51: '小毛毛雨', 53: '毛毛雨', 55: '大毛毛雨',
  61: '小雨', 63: '中雨', 65: '大雨', 71: '小雪', 73: '中雪', 75: '大雪',
  80: '小阵雨', 81: '中阵雨', 82: '大阵雨', 95: '雷暴', 96: '雷暴+冰雹',
}

export const weatherTool: ToolDef = {
  name: 'weather',
  description: '查询全球任意地点的实时天气和未来预报。不需要 API Key。用于了解天气情况、辅助出行决策。',
  parameters: {
    type: 'object',
    properties: {
      location: { type: 'string', description: '城市名或坐标，如 "北京"、"London"、"39.9,116.4"' },
      days: { type: 'number', description: '预报天数，1-7，默认 1' },
    },
    required: ['location'],
  },
  handler: async (args) => {
    const location = String(args.location || '').trim()
    if (!location) return '请提供城市名或坐标'

    const isCoords = /^-?\d+\.?\d*,-?\d+\.?\d*$/.test(location)
    const days = Math.min(Math.max(Number(args.days) || 1, 1), 7)

    let lat: string, lon: string
    if (isCoords) {
      const [la, lo] = location.split(',')
      lat = la!
      lon = lo!
    } else {
      const geoRes = await fetch(
        `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(location)}&count=1&language=en&format=json`,
      )
      if (!geoRes.ok) return `找不到城市: ${location}`
      const geoData = await geoRes.json()
      if (!geoData.results?.length) return `找不到城市: ${location}`
      lat = String(geoData.results[0].latitude)
      lon = String(geoData.results[0].longitude)
    }

    const weatherRes = await fetch(
      `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m&daily=temperature_2m_max,temperature_2m_min,weather_code,precipitation_sum,wind_speed_10m_max&timezone=auto&forecast_days=${days}`,
    )
    if (!weatherRes.ok) return `天气 API 错误: ${weatherRes.status}`

    const data = await weatherRes.json()
    const current = data.current
    const currentWeather = WMO_CODES[current.weather_code] || `码 ${current.weather_code}`

    let result = `[时区] ${data.timezone}\n`
    result += `[温度] 当前 ${current.temperature_2m}°C (体感 ${current.apparent_temperature}°C)\n`
    result += `[湿度] 湿度 ${current.relative_humidity_2m}% | [风速] 风速 ${current.wind_speed_10m}km/h\n`
    result += `[天气] ${currentWeather}\n\n`

    if (data.daily) {
      result += '[预报] 预报:\n'
      for (let i = 0; i < data.daily.time.length; i++) {
        const w = WMO_CODES[data.daily.weather_code[i]] || `码 ${data.daily.weather_code[i]}`
        result += `  ${data.daily.time[i]}: ${data.daily.temperature_2m_min[i]}~${data.daily.temperature_2m_max[i]}°C ${w} [降水]${data.daily.precipitation_sum[i] || 0}mm\n`
      }
    }

    return result
  },
}
