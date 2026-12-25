export interface PlaceResult {
  name: string
  address: string
  lat: string
  lon: string
  googleMapsUrl: string
}

export class MapsService {
  private readonly userLocations = new Map<string, { lat: number; lon: number }>()

  setUserLocation(chatId: string, lat: number, lon: number): void {
    this.userLocations.set(chatId, { lat, lon })
  }

  async findPlaces(query: string, city?: string, chatId?: string): Promise<PlaceResult[]> {
    const cleanQuery = query.trim()
    if (!cleanQuery) {
      throw new Error('Search query is required.')
    }

    const coords = chatId ? this.userLocations.get(chatId) : undefined
    let url: string

    if (!city?.trim() && coords) {
      const delta = 0.08
      const viewbox = `${coords.lon - delta},${coords.lat + delta},${coords.lon + delta},${coords.lat - delta}`
      url = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(cleanQuery)}&format=json&limit=5&viewbox=${viewbox}&bounded=1`
    } else {
      const searchText = city?.trim() ? `${cleanQuery}, ${city.trim()}` : cleanQuery
      url = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(searchText)}&format=json&limit=5`
    }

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

  async getDistance(origin: string, destination: string): Promise<{
    origin: string
    destination: string
    distanceKm: number
    googleMapsDirectionsUrl: string
  }> {
    const [origList, destList] = await Promise.all([
      this.findPlaces(origin),
      this.findPlaces(destination)
    ])

    const a = origList[0]
    const b = destList[0]
    if (!a || !b) {
      throw new Error('Could not locate one or both places.')
    }

    const toRad = (deg: number) => (deg * Math.PI) / 180
    const lat1 = Number(a.lat)
    const lon1 = Number(a.lon)
    const lat2 = Number(b.lat)
    const lon2 = Number(b.lon)

    const R = 6371
    const dLat = toRad(lat2 - lat1)
    const dLon = toRad(lon2 - lon1)
    const h =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2
    const distanceKm = Math.round(2 * R * Math.asin(Math.sqrt(h)) * 10) / 10

    return {
      origin: a.name,
      destination: b.name,
      distanceKm,
      googleMapsDirectionsUrl: `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(origin)}&destination=${encodeURIComponent(destination)}`
    }
  }
}
