"""Observatory VaaS adapters (Xinglong digital twin + NAOC webhook interface)."""

from __future__ import annotations

from abc import ABC, abstractmethod
from datetime import datetime, timezone
from typing import Any

import astropy.units as u
import numpy as np
from astropy.coordinates import AltAz, EarthLocation, SkyCoord, get_sun
from astropy.time import Time

XINGLONG_LOCATION = EarthLocation(lat=40.3958 * u.deg, lon=117.5775 * u.deg, height=960 * u.m)


class ObservatoryAdapter(ABC):
    @abstractmethod
    def compute_visibility(self, ra_deg: float, dec_deg: float, start_utc: str) -> dict[str, Any]:
        """Compute night observability and airmass curve for a target."""

    @abstractmethod
    def dispatch_observation(self, toi_id: str, gaia_id: str, slot_id: str, ra_deg: float, dec_deg: float) -> dict[str, Any]:
        """Dispatch ToO request to observatory queue."""


class XinglongDigitalTwinAdapter(ObservatoryAdapter):
    """Physical digital twin for NAOC Xinglong Station (40.3958N, 117.5775E, 960m)."""

    def compute_visibility(self, ra_deg: float, dec_deg: float, start_utc: str = "2026-12-07T10:30:00Z") -> dict[str, Any]:
        t0 = Time(start_utc.rstrip("Z"), format="isot", scale="utc")
        grid = t0 + np.linspace(0.0, 10.5, 22) * u.hour
        frame = AltAz(obstime=grid, location=XINGLONG_LOCATION)
        sun_alt = get_sun(grid).transform_to(frame).alt.deg
        coord = SkyCoord(ra=ra_deg * u.deg, dec=dec_deg * u.deg)
        tgt_alt = coord.transform_to(frame).alt.deg

        valid = (sun_alt < -18.0) & (tgt_alt >= 27.1)
        if not np.any(valid):
            return {"observable": False, "min_airmass": None, "max_alt_deg": round(float(np.max(tgt_alt)), 2)}
        max_alt = float(np.max(tgt_alt[valid]))
        min_airmass = float(1.0 / np.sin(np.deg2rad(max_alt)))
        return {
            "observable": True,
            "max_alt_deg": round(max_alt, 2),
            "min_airmass": round(min_airmass, 3),
            "curve": [
                {
                    "utc": str(t.isot) + "Z",
                    "alt_deg": round(float(alt), 2),
                    "airmass": round(float(1.0 / np.sin(np.deg2rad(alt))), 3) if alt > 10.0 else None,
                    "sun_alt_deg": round(float(sa), 2),
                }
                for t, alt, sa in zip(grid, tgt_alt, sun_alt)
            ],
        }

    def dispatch_observation(self, toi_id: str, gaia_id: str, slot_id: str, ra_deg: float, dec_deg: float) -> dict[str, Any]:
        return {
            "status": "OBS_SCHEDULED",
            "observatory": "XINGLONG_216_AND_SCHMIDT",
            "slot_id": slot_id,
            "toi_id": toi_id,
            "gaia_dr4_source_id": gaia_id,
            "dispatched_at": datetime.now(timezone.utc).isoformat(),
            "mode": "digital_twin",
        }


class NAOCWebhookAdapter(ObservatoryAdapter):
    """Production webhook adapter stub for NAOC/NADC real telescope scheduling."""

    def __init__(self, endpoint_url: str) -> None:
        self.endpoint_url = endpoint_url

    def compute_visibility(self, ra_deg: float, dec_deg: float, start_utc: str = "2026-12-07T10:30:00Z") -> dict[str, Any]:
        return XinglongDigitalTwinAdapter().compute_visibility(ra_deg, dec_deg, start_utc)

    def dispatch_observation(self, toi_id: str, gaia_id: str, slot_id: str, ra_deg: float, dec_deg: float) -> dict[str, Any]:
        raise NotImplementedError("NAOC live telescope webhook requires Phase 3 observatory credentials")
