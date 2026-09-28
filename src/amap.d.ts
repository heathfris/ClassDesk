interface AMapLngLat {
  getLng(): number;
  getLat(): number;
}

interface AMapOverlay {
  setPosition(position: [number, number]): void;
  setCenter(position: [number, number]): void;
  setMap(map: AMapInstance | null): void;
}

interface AMapInstance {
  on(type: "click", listener: (event: { lnglat: AMapLngLat }) => void): void;
  off(type: "click", listener: (event: { lnglat: AMapLngLat }) => void): void;
  setCenter(position: [number, number]): void;
  setZoomAndCenter(zoom: number, position: [number, number]): void;
  destroy(): void;
}

interface AMapGeocoderInstance {
  getLocation(address: string, callback: (status: string, result: { geocodes?: Array<{ location: AMapLngLat }> }) => void): void;
}

interface AMapNamespace {
  Map: new (container: HTMLElement, options: { center: [number, number]; zoom: number; resizeEnable: boolean }) => AMapInstance;
  Marker: new (options: { position: [number, number]; title?: string; map?: AMapInstance; icon?: string; content?: string }) => AMapOverlay;
  Circle: new (options: { center: [number, number]; radius: number; strokeColor: string; strokeWeight: number; fillColor: string; fillOpacity: number; map?: AMapInstance }) => AMapOverlay;
  Geocoder: new (options: { city: string }) => AMapGeocoderInstance;
  plugin(name: string, callback: () => void): void;
}

interface Window {
  AMap?: AMapNamespace;
  _AMapSecurityConfig?: { serviceHost: string };
}
