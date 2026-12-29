import { useEffect, useRef, type RefObject } from "react";

/** What the Places Autocomplete hands back (only the fields we ask for). */
export type PlaceResult = {
  address_components?: { types: string[]; long_name: string; short_name: string }[];
  formatted_address?: string;
};

export type AutocompleteOptions = {
  types?: string[];
  componentRestrictions?: { country: string | string[] };
  fields?: string[];
};

type Autocomplete = {
  addListener: (event: string, handler: () => void) => { remove: () => void };
  getPlace: () => PlaceResult;
};

type PlacesApi = {
  Autocomplete: new (input: HTMLInputElement, options: AutocompleteOptions) => Autocomplete;
};

function placesApi(): PlacesApi | null {
  if (typeof window === "undefined") return null;
  const g = (window as unknown as { google?: { maps?: { places?: PlacesApi } } }).google;
  return g?.maps?.places?.Autocomplete ? g.maps.places : null;
}

const SCRIPT_ID = "google-maps-places";
let loading: Promise<void> | null = null;

/**
 * Loads the Maps script (Places library) once per page. Rejects when no
 * API key is set, so address fields stay plain inputs. Callers must catch.
 */
export function loadGoogleMaps(): Promise<void> {
  if (placesApi()) return Promise.resolve();
  if (loading) return loading;
  const key = process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY?.trim();
  if (!key || typeof document === "undefined") {
    return Promise.reject(new Error("Google Maps is not configured"));
  }

  loading = new Promise<void>((resolve, reject) => {
    const fail = () => {
      document.getElementById(SCRIPT_ID)?.remove();
      loading = null;
      reject(new Error("Google Maps failed to load"));
    };
    const script = document.createElement("script");
    script.id = SCRIPT_ID;
    script.async = true;
    script.src = `https://maps.googleapis.com/maps/api/js?key=${key}&libraries=places&v=weekly`;
    // The places library can register a moment after the script's load event.
    script.onload = () => {
      let tries = 0;
      const check = () => {
        if (placesApi()) resolve();
        else if (++tries > 100) fail();
        else setTimeout(check, 50);
      };
      check();
    };
    script.onerror = fail;
    document.head.appendChild(script);
  });
  return loading;
}

/**
 * Attaches Places Autocomplete to an input. The script starts loading when
 * the input comes near the screen or is first focused, whichever is first;
 * the autocomplete is attached exactly once. `options` are read at attach
 * time; the latest `onPlace` is always used without re-attaching.
 */
export function usePlacesAutocomplete(
  ref: RefObject<HTMLInputElement | null>,
  options: AutocompleteOptions,
  onPlace: (place: PlaceResult) => void
) {
  const optionsRef = useRef(options);
  const onPlaceRef = useRef(onPlace);
  useEffect(() => {
    optionsRef.current = options;
    onPlaceRef.current = onPlace;
  });

  useEffect(() => {
    const input = ref.current;
    if (!input) return;
    let cancelled = false;
    let started = false;
    let listener: { remove: () => void } | null = null;
    let observer: IntersectionObserver | null = null;

    const start = () => {
      if (started) return;
      started = true;
      observer?.disconnect();
      observer = null;
      input.removeEventListener("focus", start);
      loadGoogleMaps()
        .then(() => {
          const places = placesApi();
          if (cancelled || !places) return;
          const ac = new places.Autocomplete(input, optionsRef.current);
          listener = ac.addListener("place_changed", () => onPlaceRef.current(ac.getPlace()));
        })
        .catch(() => {
          // Stay a plain input; a later focus tries again.
          if (cancelled) return;
          started = false;
          input.addEventListener("focus", start);
        });
    };

    input.addEventListener("focus", start);
    if (typeof IntersectionObserver !== "undefined") {
      observer = new IntersectionObserver(
        (entries) => {
          if (entries.some((e) => e.isIntersecting)) start();
        },
        { rootMargin: "300px" }
      );
      observer.observe(input);
    }

    return () => {
      cancelled = true;
      observer?.disconnect();
      input.removeEventListener("focus", start);
      listener?.remove();
    };
  }, [ref]);
}
