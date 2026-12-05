"""Rebuild everything derived from data/raw: features, labels, tables, model, export.

Collection stays a separate step (`tft-collect`), because it needs the API key and takes hours.
"""

from __future__ import annotations

import sys

from . import export, features, label_comps, source_agreement, tables, train


def main() -> None:
    for step in (features, label_comps, tables, source_agreement, train, export):
        print(f"== {step.__name__.rsplit('.', 1)[-1]}")
        saved = sys.argv
        sys.argv = [step.__name__]
        try:
            step.main()
        finally:
            sys.argv = saved


if __name__ == "__main__":
    main()
