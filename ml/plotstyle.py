"""Shared dark chart style (validated categorical palette on the navy surface #0f1a2e)."""
import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402

SURFACE = "#0f1a2e"
PAGE = "#0a1222"
INK = "#e8eef7"
INK2 = "#9fb0c8"
GRID = "#243352"
# Categorical, fixed order (validated: CVD ΔE>=18.3, normal-vision ΔE>=19.4, contrast>=3:1)
CLASS_COLORS = {
    "normal": "#00a888",
    "short_circuit": "#338ced",
    "degradation": "#e76624",
    "open_circuit": "#9887ef",
    "shading": "#d28e05",
}
SERIES = ["#338ced", "#00a888", "#e76624", "#9887ef"]
CRITICAL = "#dc3c3d"
GOOD = "#0aac23"
ACCENT = "#00d4b4"


def apply():
    plt.rcParams.update({
        "figure.facecolor": SURFACE, "axes.facecolor": SURFACE, "savefig.facecolor": SURFACE,
        "axes.edgecolor": GRID, "axes.labelcolor": INK2, "xtick.color": INK2, "ytick.color": INK2,
        "text.color": INK, "axes.titlecolor": INK, "axes.grid": True, "grid.color": GRID,
        "grid.linewidth": 0.6, "axes.spines.top": False, "axes.spines.right": False,
        "font.size": 10, "axes.titlesize": 12, "axes.titleweight": "bold", "legend.frameon": False,
        "legend.labelcolor": INK2, "lines.linewidth": 1.6, "figure.dpi": 110,
    })
