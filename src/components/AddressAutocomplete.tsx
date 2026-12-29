"use client";

import { useRef, useState } from "react";
import { Field, Input } from "@/components/ui";
import { usePlacesAutocomplete } from "@/lib/google-maps";

/**
 * Four address inputs (street/city/state/zip) wired to Google Places
 * Autocomplete on the street field. When the user selects a suggestion,
 * city/state/zip auto-fill. If the Maps script isn't loaded (no API key
 * set), this degrades to plain manual inputs — same UX, no errors.
 *
 * The Maps script is loaded on demand by `usePlacesAutocomplete`
 * (src/lib/google-maps.ts) when the street field nears the screen or is
 * first focused, so pages without an address form never load it.
 */
export default function AddressAutocomplete({
  defaultStreet = "",
  defaultCity = "",
  defaultState = "",
  defaultZip = "",
  streetName = "street",
  streetLabel = "Street",
  streetHint = "Start typing — addresses autofill city/state/ZIP.",
  onChange,
}: {
  defaultStreet?: string;
  defaultCity?: string;
  defaultState?: string;
  defaultZip?: string;
  /** Form field name for the street line. Listings use "address". */
  streetName?: string;
  streetLabel?: string;
  streetHint?: string;
  /** Optional: told about every change, for forms that keep their own state. */
  onChange?: (v: { street: string; city: string; state: string; zip: string }) => void;
}) {
  const [street, setStreet] = useState(defaultStreet);
  const [city, setCity] = useState(defaultCity);
  const [stateCode, setStateCode] = useState(defaultState);
  const [zip, setZip] = useState(defaultZip);

  const streetRef = useRef<HTMLInputElement>(null);
  const current = { street, city, state: stateCode, zip };
  const report = (patch: Partial<typeof current>) => onChange?.({ ...current, ...patch });

  usePlacesAutocomplete(
    streetRef,
    {
      types: ["address"],
      componentRestrictions: { country: "us" },
      fields: ["address_components", "formatted_address"],
    },
    (place) => {
      const comps = place.address_components || [];
      const get = (type: string, useShort = false) => {
        const c = comps.find((x) => x.types.includes(type));
        return c ? (useShort ? c.short_name : c.long_name) : "";
      };
      const streetNumber = get("street_number");
      const route = get("route");
      const newStreet = [streetNumber, route].filter(Boolean).join(" ");
      const newCity =
        get("locality") || get("postal_town") || get("sublocality_level_1");
      const newState = get("administrative_area_level_1", true);
      const newZip = get("postal_code");
      if (newStreet) setStreet(newStreet);
      if (newCity) setCity(newCity);
      if (newState) setStateCode(newState);
      if (newZip) setZip(newZip);
      report({
        ...(newStreet ? { street: newStreet } : {}),
        ...(newCity ? { city: newCity } : {}),
        ...(newState ? { state: newState } : {}),
        ...(newZip ? { zip: newZip } : {}),
      });
    }
  );

  return (
    <>
      <div className="sm:col-span-2">
        <Field label={streetLabel} hint={streetHint}>
          <Input
            ref={streetRef}
            name={streetName}
            autoComplete="off"
            value={street}
            onChange={(e) => {
              setStreet(e.target.value);
              report({ street: e.target.value });
            }}
          />
        </Field>
      </div>
      <Field label="City">
        <Input name="city" value={city} onChange={(e) => {
            setCity(e.target.value);
            report({ city: e.target.value });
          }} />
      </Field>
      <Field label="State">
        <Input name="state" value={stateCode} onChange={(e) => {
            setStateCode(e.target.value);
            report({ state: e.target.value });
          }} />
      </Field>
      <Field label="ZIP">
        <Input name="zip" value={zip} onChange={(e) => {
            setZip(e.target.value);
            report({ zip: e.target.value });
          }} />
      </Field>
    </>
  );
}
