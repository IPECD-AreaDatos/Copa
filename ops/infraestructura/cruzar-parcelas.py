#!/usr/bin/env python3
"""Cruza las adremas del padrón agrícola con una capa parcelaria autorizada."""

import argparse
import csv
import json
import math
from pathlib import Path
from unicodedata import normalize


def adrema(raw):
    if not isinstance(raw, (str, int)) or isinstance(raw, bool):
        return ""
    return "".join(normalize("NFKC", str(raw)).upper().split())


def ring_is_closed(ring):
    return (
        isinstance(ring, list)
        and len(ring) >= 4
        and ring[0] == ring[-1]
        and all(
            isinstance(point, list)
            and len(point) >= 2
            and all(type(value) in (int, float) and math.isfinite(value) for value in point)
            for point in ring
        )
    )


def parcel_geometry(feature):
    geometry = feature.get("geometry")
    if not isinstance(geometry, dict):
        return None
    kind = geometry.get("type")
    coordinates = geometry.get("coordinates")
    if kind not in {"Polygon", "MultiPolygon"} or not isinstance(coordinates, list):
        return None
    polygons = [coordinates] if kind == "Polygon" else coordinates
    if polygons and all(isinstance(polygon, list) and polygon and all(map(ring_is_closed, polygon)) for polygon in polygons):
        return geometry
    return None


def cross_parcels(keys, collection, property_name):
    if not isinstance(collection, dict) or collection.get("type") != "FeatureCollection" or not isinstance(collection.get("features"), list):
        raise ValueError("La capa debe ser un GeoJSON FeatureCollection.")
    features = {}
    found = set()
    ambiguous = set()
    column_found = False
    for feature in collection["features"]:
        props = feature.get("properties") if isinstance(feature, dict) else None
        if not isinstance(props, dict):
            continue
        properties = {key.casefold(): value for key, value in props.items()}
        column_found = column_found or property_name in properties
        key = adrema(properties.get(property_name))
        if not key or key not in keys:
            continue
        if key in found:
            ambiguous.add(key)
        found.add(key)
        geometry = parcel_geometry(feature)
        if geometry:
            features[key] = {"type": "Feature", "properties": {"adrema": key}, "geometry": geometry}
    if collection["features"] and not column_found:
        raise ValueError(f"La capa no contiene el campo {property_name}.")
    matched = sorted(features.keys() - ambiguous)
    return (
        {"type": "FeatureCollection", "features": [features[key] for key in matched]},
        {
            "adremas_solicitadas": len(keys),
            "cruzadas": len(matched),
            "duplicadas_en_capa": len(ambiguous),
            "sin_poligono_valido": len(found - ambiguous - features.keys()),
            "ausentes_en_capa": len(keys - found),
        },
    )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("padron", type=Path, help="CSV con la adrema de cada parcela")
    parser.add_argument("capa", type=Path, help="GeoJSON parcelario en WGS 84")
    parser.add_argument("salida", type=Path, help="GeoJSON nuevo con las parcelas cruzadas")
    parser.add_argument("--campo-padron", default="adrema")
    parser.add_argument("--campo-capa", default="adrema")
    args = parser.parse_args()

    with args.padron.open(encoding="utf-8-sig", newline="") as source:
        reader = csv.DictReader(source)
        field = next((name for name in reader.fieldnames or [] if name.strip().casefold() == args.campo_padron.casefold()), None)
        if field is None:
            parser.error(f"El padrón debe tener la columna {args.campo_padron}.")
        keys = {key for row in reader if (key := adrema(row[field]))}
    try:
        collection = json.loads(args.capa.read_text(encoding="utf-8-sig"))
        result, status = cross_parcels(keys, collection, args.campo_capa.casefold())
        with args.salida.open("x", encoding="utf-8") as output:
            json.dump(result, output, ensure_ascii=False, allow_nan=False)
            output.write("\n")
    except (OSError, ValueError) as exc:
        parser.error(str(exc))
    print(json.dumps(status, ensure_ascii=False))


if __name__ == "__main__":
    main()
