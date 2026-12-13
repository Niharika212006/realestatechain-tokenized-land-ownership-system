import { formatShortINR, esc } from './api.js';

export class RegistryMap {
  constructor(elementId, { onSelectPlot, onPolygonCaptured }) {
    this.onSelectPlot = onSelectPlot;
    this.onPolygonCaptured = onPolygonCaptured;
    this.drawingMode = false;
    this.drawnPoints = [];
    this.drawLayer = L.layerGroup();
    this.parcelsLayer = L.layerGroup();

    const street = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19,
    });
    const satellite = L.tileLayer(
      'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
      {
        attribution: 'Tiles &copy; Esri',
        maxZoom: 19,
      }
    );

    this.map = L.map(elementId, {
      center: [20.5937, 78.9629],
      zoom: 5,
      layers: [street],
    });

    L.control.layers({ 'Street Map': street, 'Satellite View': satellite }, {}).addTo(this.map);
    this.parcelsLayer.addTo(this.map);
    this.drawLayer.addTo(this.map);

    this.map.on('click', (e) => {
      if (!this.drawingMode) return;
      this.drawnPoints.push([Number(e.latlng.lat.toFixed(6)), Number(e.latlng.lng.toFixed(6))]);
      this.renderDrawnPoints();
      if (this.drawnPoints.length === 4) {
        const captured = [...this.drawnPoints];
        this.setDrawingMode(false);
        this.onPolygonCaptured?.(captured);
      }
    });
  }

  resetView() {
    this.map.setView([20.5937, 78.9629], 5);
  }

  invalidate() {
    setTimeout(() => this.map.invalidateSize(), 120);
  }

  setDrawingMode(enabled) {
    this.drawingMode = enabled;
    if (enabled) {
      this.drawnPoints = [];
      this.drawLayer.clearLayers();
      this.map.getContainer().style.cursor = 'crosshair';
    } else {
      this.map.getContainer().style.cursor = '';
    }
  }

  renderDrawnPoints() {
    this.drawLayer.clearLayers();
    this.drawnPoints.forEach((pt) => {
      L.circleMarker(pt, { radius: 6, color: '#0f766e', fillColor: '#14b8a6', fillOpacity: 0.9 }).addTo(this.drawLayer);
    });
    if (this.drawnPoints.length >= 2) {
      L.polygon(this.drawnPoints, { color: '#0f766e', weight: 2, fillOpacity: 0.2 }).addTo(this.drawLayer);
    }
  }

  renderPlots(plots, selectedPlotId = null) {
    this.parcelsLayer.clearLayers();

    for (const plot of plots) {
      const color = plot.isEncumbered ? '#b91c1c' : plot.isFractionalized ? '#4338ca' : '#15803d';
      const isSelected = plot.id === selectedPlotId;

      if (Array.isArray(plot.polygon) && plot.polygon.length >= 3) {
        const poly = L.polygon(plot.polygon, {
          color,
          weight: isSelected ? 4 : 2,
          fillColor: color,
          fillOpacity: isSelected ? 0.35 : 0.18,
        });
        poly.on('click', () => this.onSelectPlot(plot.id));
        poly.addTo(this.parcelsLayer);
      }

      const marker = L.circleMarker([plot.lat, plot.lng], {
        radius: isSelected ? 10 : 7,
        color: '#ffffff',
        weight: 2,
        fillColor: color,
        fillOpacity: 0.95,
      });

      const statusLabel = plot.isEncumbered
        ? 'LOCKED (Lien/Dispute)'
        : plot.isFractionalized
        ? 'Fractional SM-REIT'
        : 'Clean Title';

      marker.bindPopup(`
        <strong>${esc(plot.name)}</strong><br>
        Survey: ${esc(plot.surveyNumber)}<br>
        ${esc(plot.city)}, ${esc(plot.stateCode)} &bull; ${Number(plot.areaSqft).toLocaleString('en-IN')} sq.ft.<br>
        Value: <strong>${esc(formatShortINR(plot.marketValueInr))}</strong><br>
        Status: ${esc(statusLabel)}
      `);

      marker.on('click', () => {
        this.onSelectPlot(plot.id);
        this.map.setView([plot.lat, plot.lng], 14);
      });
      marker.addTo(this.parcelsLayer);
    }
  }

  focusPlot(plot) {
    if (!plot) return;
    this.map.setView([plot.lat, plot.lng], 14);
  }
}
