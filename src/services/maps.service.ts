export interface PlaceResult {
  name: string
  address: string
  lat: string
  lon: string
  googleMapsUrl: string
}

export class MapsService {
  async findPlaces(query: string, city?: string): Promise<PlaceResult[]> {
    const cleanQuery = query.trim()
    if (!cleanQuery) {
      throw new Error('Search query is required.')
    }

    const searchText = city?.trim() ? `${cleanQuery}, ${city.trim()}` : cleanQuery
    const url = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(searchText)}&format=json&limit=5`

    const res = await fetch(url, {
      headers: {
        'User-Agent': 'WhatsApp-AI-Assistant/1.0'
      }
    })

    if (!res.ok) {
      throw new Error(`Maps lookup failed (${res.status})`)
    }

    const data = (await res.json()) as Array<{
      display_name?: string
      lat?: string
      lon?: string
    }>

    return data.slice(0, 5).map(item => {
      const lat = item.lat || '0'
      const lon = item.lon || '0'
      const displayName = item.display_name || cleanQuery
      const shortName = displayName.split(',')[0].trim()
      return {
        name: shortName,
        address: displayName,
        lat,
        lon,
        googleMapsUrl: `https://www.google.com/maps/search/?api=1&query=${lat},${lon}`
      }
    })
  }
}
