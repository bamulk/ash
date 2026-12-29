"use client";

import { useRef, useState } from "react";
import { Input } from "@/components/ui";
import { usePlacesAutocomplete } from "@/lib/google-maps";

/**
 * Single-line address input with Google Places Autocomplete. On select,
 * the input value becomes the formatted address (e.g. "123 Main St,
 * Sacramento, CA 95825, USA"). Degrades to a plain input when no Maps
 * key is set. The script loads on demand (src/lib/google-maps.ts).
 */
export default function AddressLineInput({
  name = "address",
  defaultValue = "",
  placeholder,
}: {
  name?: string;
  defaultValue?: string;
  placeholder?: string;
}) {
  const [value, setValue] = useState(defaultValue);
  const ref = useRef<HTMLInputElement>(null);

  usePlacesAutocomplete(
    ref,
    {
      types: ["address"],
      componentRestrictions: { country: "us" },
      fields: ["formatted_address"],
    },
    (place) => {
      if (place?.formatted_address) setValue(place.formatted_address);
    }
  );

  return (
    <Input
      ref={ref}
      name={name}
      autoComplete="off"
      placeholder={placeholder}
      value={value}
      onChange={(e) => setValue(e.target.value)}
    />
  );
}
