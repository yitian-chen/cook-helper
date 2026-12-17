"""Recommend and apply incremental menu changes."""
from typing import Literal
from pydantic import Field

from .cooking import Resource, STEPS
from .domain import INGREDIENTS, Strict, allowed
from .menu import CATALOG, inventory_details, portions, rank


class Swap(Strict):
    dish_id: str
    ingredient_id: str | None = None
    exclude_ingredients: list[str] = Field(default_factory=list)
    avoid_equipment: list[Resource] = Field(default_factory=list)
    quick: bool = False
    target_name: str | None = None


class Recommendation(Swap):
    mode: Literal["replace", "add"] = "add"
    dish_id: str | None = None


def shopping_amounts(dishes, items):
    return {(row["name"], row["unit"]): row["missing"]
            for row in inventory_details(dishes, items) if row["missing"]}


def recommendations(state, prefs, request, kitchen, exclude_ids=()):
    menu = state["menu"]
    source = request.dish_id
    if request.mode == "replace" and source not in {d["id"] for d in menu["dishes"]}:
        raise ValueError("请选择当前餐单中的菜")
    existing = ([d for d in menu["dishes"] if d["id"] != source]
                if request.mode == "replace" else list(menu["dishes"]))
    original = CATALOG[source] if source else None
    items = state["items"]
    stock = {i["ingredient_id"] for i in items if i["amount"] != 0}
    preferred = set(state.get("preferred_foods", []))
    used = {d["id"] for d in menu["dishes"]}
    before = shopping_amounts(menu["dishes"], items)
    candidates = []
    for recipe in CATALOG.values():
        if recipe.id in used or recipe.id in exclude_ids or not allowed(recipe, prefs):
            continue
        if request.target_name and recipe.name != request.target_name:
            continue
        if (request.mode == "replace" and not request.target_name
                and recipe.course != original.course and {recipe.course, original.course} != {"main","side"}):
            continue
        featured = {i.ingredient_id for i in recipe.ingredients if not i.optional and i.role != "seasoning"}
        if request.ingredient_id and request.ingredient_id not in featured:
            continue
        if any(i.ingredient_id in request.exclude_ingredients for i in recipe.ingredients):
            continue
        equipment = {e for step in STEPS[recipe.id] for e in step["equipment"]}
        if kitchen and "rice_cooker" in equipment and not kitchen["rice_cooker"]:
            equipment = equipment - {"rice_cooker"} | {"pot","burner"}
        if equipment.intersection(request.avoid_equipment) or kitchen and any(not kitchen[e] for e in equipment):
            continue
        count = len(menu["dishes"]) + (request.mode == "add")
        dish = portions(recipe, menu["people"], count)
        after = shopping_amounts([*existing, dish], items)
        added = [dict(name=n, unit=u, amount=round(q-before.get((n,u),0),2))
                 for (n,u),q in after.items() if q > before.get((n,u),0)]
        saved = [dict(name=n, unit=u, amount=round(q-after.get((n,u),0),2))
                 for (n,u),q in before.items() if q > after.get((n,u),0)]
        have = sorted(featured & stock, key=lambda k:(k not in preferred,k))
        reasons = []
        if have:
            reasons.append("用上现有的" + "、".join(INGREDIENTS[k]["name"] for k in have[:3]))
        if "burner" not in equipment:
            reasons.append("不用占灶眼")
        elif original and original.time_minutes > recipe.time_minutes:
            reasons.append(f"比原菜约快 {original.time_minutes-recipe.time_minutes} 分钟")
        if not reasons:
            reasons.append("主要食材是" + "、".join(INGREDIENTS[k]["name"] for k in sorted(featured)[:3]))
        reason = "，".join(reasons)
        row = dict(id=recipe.id,name=recipe.name,reason=reason,minutes=recipe.time_minutes,
                   added=added,saved=saved,needs_shopping=bool(after),equipment=sorted(equipment))
        score = rank(recipe,existing,items,menu["people"],count) + 3*len(preferred & featured & stock)
        candidates.append((row, featured, score))
    result = []
    covered = set()
    while candidates and len(result) < 4:
        def priority(entry):
            row, foods, score = entry
            overlap = len(foods & covered)/max(1,len(foods))
            return (-row["minutes"] if request.quick else 0, score - 4*overlap, -row["minutes"])
        best = max(candidates,key=priority)
        result.append(best[0])
        covered.update(best[1])
        candidates.remove(best)
    return dict(mode=request.mode,dish_id=source,request=request.model_dump(),options=result)


def alternatives(state, prefs, swap, kitchen):
    return recommendations(state, prefs, Recommendation(mode="replace",**swap.model_dump()), kitchen)


def remember_menu(state, kitchen, operation):
    state["undo_swap"] = {k:state[k] for k in ("menu","ready","timeline")}
    state["undo_swap"].update(kitchen=kitchen,operation=operation)


def reflow(menu, recipe_ids):
    count = len(recipe_ids)
    return {**menu, "dishes":[portions(CATALOG[recipe_id],menu["people"],count)
                               for recipe_id in recipe_ids]}


def apply_swap(state, source, target, kitchen):
    menu = state["menu"]
    remember_menu(state,kitchen,"replace")
    ids=[target if d["id"]==source else d["id"] for d in menu["dishes"]]
    state["confirmed"] = state.get("confirmed", state["ready"])
    state.update(menu={**reflow(menu,ids),"version":menu["version"]+1},
                 ready=False,timeline=None,swap_preview=None)


def apply_add(state, target, kitchen):
    menu=state["menu"]
    if target in {dish["id"] for dish in menu["dishes"]}:
        raise ValueError("这道菜已经在当前餐单中")
    if len(menu["dishes"]) >= 10:
        raise ValueError("当前餐单最多包含 10 道菜")
    remember_menu(state,kitchen,"add")
    state["confirmed"]=state.get("confirmed",state["ready"])
    ids=[d["id"] for d in menu["dishes"]]+[target]
    state.update(menu={**reflow(menu,ids),"version":menu["version"]+1},
                 ready=False,timeline=None,swap_preview=None)


def apply_remove(state, source, kitchen):
    menu=state["menu"]
    if source not in {dish["id"] for dish in menu["dishes"]}:
        raise ValueError("请选择当前餐单中的菜")
    if len(menu["dishes"]) <= 1:
        raise ValueError("餐单至少需要保留一道菜")
    remember_menu(state,kitchen,"remove")
    state["confirmed"]=state.get("confirmed",state["ready"])
    ids=[d["id"] for d in menu["dishes"] if d["id"]!=source]
    state.update(menu={**reflow(menu,ids),"version":menu["version"]+1},
                 ready=False,timeline=None,swap_preview=None)


def undo_swap(state,kitchen):
    previous = state.pop("undo_swap")
    version = state["menu"]["version"] + 1
    timeline = previous["timeline"] if kitchen == previous["kitchen"] else None
    state.update(menu={**previous["menu"],"version":version}, ready=previous["ready"],
                 timeline={**timeline,"version":version} if timeline else None,swap_preview=None)
