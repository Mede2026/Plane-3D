import { describe, expect, it, vi } from 'vitest';
vi.mock('cesium', () => ({ ImageryLayer: class {}, Rectangle: {}, UrlTemplateImageryProvider: class {}, Ellipsoid: {}, Cartesian3: class {}, Matrix4: class {}, BillboardCollection: class {}, EllipsoidalOccluder: class {} }));
import { decomposer } from '../src/carte/icones';
import { auxEtatsUnis } from '../src/carte/photos-usa';

describe('icônes couchées sur la carte', () => {
  it('reconstruit exactement la perspective', () => {
    for (const [a, b, c, d] of [[1, 0, 0, 1], [0.8, -0.6, 0.3, 0.4], [-0.2, -0.97, 0.5, -0.1], [0, -1, 0.5, 0]]) {
      const { tour, l, h, image } = decomposer(a, b, c, d);
      const [ct, st, ci, si] = [Math.cos(tour), Math.sin(tour), Math.cos(image), Math.sin(image)];
      expect(ct * l * ci - st * h * si).toBeCloseTo(a);
      expect(-ct * l * si - st * h * ci).toBeCloseTo(b);
      expect(st * l * ci + ct * h * si).toBeCloseTo(c);
      expect(-st * l * si + ct * h * ci).toBeCloseTo(d);
    }
  });
});
describe('photos aériennes des États-Unis', () => {
  it('couvre les grands aéroports américains', () => {
    for (const [lat, lon] of [[40.64, -73.78], [42.36, -71.01], [38.85, -77.04], [33.64, -84.43], [28.43, -81.31], [25.79, -80.29], [41.98, -87.9], [32.9, -97.04], [29.98, -95.34], [39.86, -104.67], [36.08, -115.15], [33.94, -118.41], [37.62, -122.38], [47.45, -122.31], [21.32, -157.92], [61.17, -149.99], [18.44, -66]]) {
      expect(auxEtatsUnis(lon, lat), `${lat},${lon}`).toBe(true);
    }
  });
  it('évite le Canada, le Mexique et les îles', () => {
    for (const [lat, lon] of [[45.47, -73.74], [43.68, -79.63], [42.27, -82.95], [49.19, -123.18], [48.43, -123.37], [32.54, -116.97], [31.74, -106.49], [27.48, -99.52], [25.87, -97.5], [25.04, -77.47], [45.4, -71.9], [44.23, -76.5], [46.5, -84.35], [48.4, -89.3], [45.27, -66.06]]) {
      expect(auxEtatsUnis(lon, lat), `${lat},${lon}`).toBe(false);
    }
  });
});
