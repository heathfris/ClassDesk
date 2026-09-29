import { useEffect, useRef, useState } from "react";
import { gcj02ToWgs84, wgs84ToGcj02 } from "./amapCoordinates";

export type MapCenter = { latitude: number; longitude: number };

type MapProps = {
  center?: MapCenter | null;
  onSelect?: (center: MapCenter, label: string) => void;
  readOnly?: boolean;
};

type MapConfig = { key: string; serviceHost: string };

let amapLoad: Promise<AMapNamespace> | null = null;

function loadAmap(config: MapConfig): Promise<AMapNamespace> {
  if (window.AMap) return Promise.resolve(window.AMap);
  if (amapLoad) return amapLoad;
  window._AMapSecurityConfig = { serviceHost: config.serviceHost };
  amapLoad = new Promise<AMapNamespace>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = `https://webapi.amap.com/maps?v=2.0&key=${encodeURIComponent(config.key)}&plugin=AMap.Geocoder`;
    script.async = true;
    script.onload = () => window.AMap ? resolve(window.AMap) : reject(new Error("高德地图脚本未能加载"));
    script.onerror = () => reject(new Error("高德地图加载失败，请检查网络、Key 和网站来源配置"));
    document.head.append(script);
  }).catch((error: unknown): never => {
    amapLoad = null;
    throw error;
  });
  return amapLoad;
}

export default function AttendanceMap({ center, onSelect, readOnly = false }: MapProps) {
  const mapElement = useRef<HTMLDivElement>(null);
  const [loading, setLoading] = useState(true);
  const [mapError, setMapError] = useState("");
  const [search, setSearch] = useState("");
  const [selectedLabel, setSelectedLabel] = useState("");
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  const mapRef = useRef<AMapInstance | null>(null);
  const geocoderRef = useRef<AMapGeocoderInstance | null>(null);
  const selectedMarker = useRef<AMapOverlay | null>(null);
  const currentMarker = useRef<AMapOverlay | null>(null);
  const radiusCircle = useRef<AMapOverlay | null>(null);
  const selectedPosition = useRef<[number, number] | null>(null);
  const locationWatch = useRef<number | null>(null);
  const [trackingLocation, setTrackingLocation] = useState(false);
  const [locationAccuracy, setLocationAccuracy] = useState<number | null>(null);

  useEffect(() => {
    let disposed = false;
    async function initialize() {
      setLoading(true);
      setMapError("");
      try {
        const response = await fetch("/api/attendance/map-config", { credentials: "same-origin" });
        const config = await response.json() as MapConfig & { error?: string };
        if (!response.ok || !config.key) throw new Error(config.error ?? "地图配置尚未完成");
        const AMap = await loadAmap(config);
        if (disposed || !mapElement.current) return;
        const initial = center ? wgs84ToGcj02(center.longitude, center.latitude) : { longitude: 119.1, latitude: 36.7 };
        const map = new AMap.Map(mapElement.current, {
          center: [initial.longitude, initial.latitude], zoom: center ? 17 : 12, resizeEnable: true,
        });
        mapRef.current = map;
        AMap.plugin("AMap.Geocoder", () => {
          if (!disposed) {
            geocoderRef.current = new AMap.Geocoder({ city: "全国" });
            setLoading(false);
          }
        });
      } catch (reason) {
        if (!disposed) {
          setMapError(reason instanceof Error ? reason.message : "地图加载失败");
          setLoading(false);
        }
      }
    }
    void initialize();
    return () => {
      disposed = true;
      mapRef.current?.destroy();
      mapRef.current = null;
      if (locationWatch.current !== null) navigator.geolocation?.clearWatch(locationWatch.current);
      locationWatch.current = null;
      selectedMarker.current = null;
      currentMarker.current = null;
      radiusCircle.current = null;
      selectedPosition.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    const AMap = window.AMap;
    if (!map || !AMap) return;
    const drawCenter = (longitude: number, latitude: number, label: string, report = true) => {
      const position: [number, number] = [longitude, latitude];
      selectedMarker.current?.setMap(null);
      radiusCircle.current?.setMap(null);
      selectedMarker.current = new AMap.Marker({ position, title: "签到中心", content: "<div class='attendance-map-center-marker'>签到中心</div>", map });
      radiusCircle.current = new AMap.Circle({
        center: position, radius: 75, strokeColor: "#1677ff", strokeWeight: 3,
        fillColor: "#1677ff", fillOpacity: 0.25, bubble: true,
      });
      radiusCircle.current.setMap(map);
      selectedPosition.current = position;
      map.setZoomAndCenter(17, position);
      setSelectedLabel(label);
      if (report) onSelectRef.current?.(gcj02ToWgs84(longitude, latitude), label);
    };
    if (center) {
      const converted = wgs84ToGcj02(center.longitude, center.latitude);
      drawCenter(converted.longitude, converted.latitude, readOnly ? "已发布签到地点" : selectedLabel || "已选签到地点", false);
    } else {
      selectedMarker.current?.setMap(null);
      radiusCircle.current?.setMap(null);
      selectedPosition.current = null;
      setSelectedLabel("");
    }
    if (readOnly) return;
    const handleMapClick = (event: { lnglat: AMapLngLat }) => {
      drawCenter(event.lnglat.getLng(), event.lnglat.getLat(), "地图选点");
    };
    map.on("click", handleMapClick);
    return () => map.off("click", handleMapClick);
  }, [center?.latitude, center?.longitude, loading, readOnly]);

  function searchLocation() {
    const geocoder = geocoderRef.current;
    const map = mapRef.current;
    const AMap = window.AMap;
    const keyword = search.trim();
    if (!keyword || !geocoder || !map || !AMap) return;
    geocoder.getLocation(keyword, (status, result) => {
      if (status !== "complete" || !result.geocodes?.length) {
        setMapError("没有找到这个地点，请换个关键词或直接点击地图");
        return;
      }
      const location = result.geocodes[0].location;
      const position: [number, number] = [location.getLng(), location.getLat()];
      map.setZoomAndCenter(17, position);
      selectedMarker.current?.setMap(null);
      radiusCircle.current?.setMap(null);
      selectedMarker.current = new AMap.Marker({ position, title: keyword, content: "<div class='attendance-map-center-marker'>签到中心</div>", map });
      radiusCircle.current = new AMap.Circle({
        center: position, radius: 75, strokeColor: "#1677ff", strokeWeight: 3,
        fillColor: "#1677ff", fillOpacity: 0.25, bubble: true,
      });
      radiusCircle.current.setMap(map);
      selectedPosition.current = position;
      const point = gcj02ToWgs84(position[0], position[1]);
      onSelectRef.current?.(point, keyword);
      setSelectedLabel(keyword);
      setMapError("");
    });
  }

  function toggleCurrentLocation() {
    const map = mapRef.current;
    const AMap = window.AMap;
    if (!navigator.geolocation || !map || !AMap) {
      setMapError("此设备暂不支持浏览器定位，可搜索地点或直接点击地图选点");
      return;
    }
    if (locationWatch.current !== null) {
      navigator.geolocation.clearWatch(locationWatch.current);
      locationWatch.current = null;
      setTrackingLocation(false);
      return;
    }
    let firstFix = true;
    setLocationAccuracy(null);
    locationWatch.current = navigator.geolocation.watchPosition(({ coords }) => {
      setLocationAccuracy(Number.isFinite(coords.accuracy) ? Math.ceil(coords.accuracy) : null);
      const gcj = wgs84ToGcj02(coords.longitude, coords.latitude);
      const position: [number, number] = [gcj.longitude, gcj.latitude];
      if (firstFix) {
        map.setZoomAndCenter(17, position);
        firstFix = false;
      }
      if (!currentMarker.current) currentMarker.current = new AMap.Marker({ position, title: "设备当前位置", content: "<div class='attendance-map-current-marker'></div>", map });
      else currentMarker.current.setPosition(position);
      setMapError("");
    }, () => {
      setMapError("无法获取当前位置；你仍可搜索地点或直接点击地图选点");
      if (locationWatch.current !== null) navigator.geolocation.clearWatch(locationWatch.current);
      locationWatch.current = null;
      setTrackingLocation(false);
    }, {
      enableHighAccuracy: true, timeout: 15_000, maximumAge: 0,
    });
    setTrackingLocation(true);
  }

  return <div className={`attendance-map-card${readOnly ? " read-only" : ""}`}>
    <div className="attendance-map-tools">
      {!readOnly && <>
        <label className="attendance-map-search">地点搜索<input aria-label="搜索签到地点" value={search} onChange={(event) => setSearch(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") searchLocation(); }} placeholder="搜索学校、教学楼或附近地点" /></label>
        <button type="button" className="secondary" disabled={loading} onClick={searchLocation}>搜索</button>
      </>}
      <button type="button" className="secondary" disabled={loading} onClick={toggleCurrentLocation}>{trackingLocation ? "停止实时定位" : "实时显示当前位置"}</button>
    </div>
    <div className="attendance-map-canvas" ref={mapElement} role="img" aria-label="签到地点地图" />
    <div className="attendance-map-caption">
      <span>{loading ? "正在加载地图…" : trackingLocation ? (readOnly ? "当前位置标记会随设备移动；签到中心保持发布时的位置" : "当前位置标记会随设备移动；点击地图设置签到中心") : selectedLabel || (readOnly ? "已发布签到中心" : "点击地图选择签到中心")}</span>
      <strong>半径 75 米</strong>
    </div>
    <div className="attendance-map-caption">
      <span>蓝色圆圈：签到范围（直径 150 米）；绿色圆点：设备位置</span>
      <button type="button" className="secondary" disabled={loading || !selectedLabel} onClick={() => {
        if (selectedPosition.current) mapRef.current?.setZoomAndCenter(17, selectedPosition.current);
      }}>查看签到范围</button>
    </div>
    {locationAccuracy !== null && <p className="attendance-map-location-status">
      设备定位误差约 {locationAccuracy} 米{locationAccuracy > 150 ? "，位置仅供参考" : ""}，请核对蓝色签到中心是否在目标楼房内。设备定位不会自动修改签到中心。
    </p>}
    {mapError && <p className="error attendance-map-error" role="alert">{mapError}</p>}
  </div>;
}
