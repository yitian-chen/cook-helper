from fastapi.testclient import TestClient

from app import store, v2_state
from app.domain import Preferences
from app.main import app
from app.menu import CATALOG, portions, meal_reports
from app.replacements import (Swap, alternatives, apply_add, apply_remove,
                              undo_swap)


def meal_state():
    state = v2_state.fresh(1)
    state.update(items=[{"ingredient_id":i,"amount":1,"unit":"piece"} for i in ("beef","cucumber","egg")],
                 preferred_foods=["beef"], ready=True,
                 menu=dict(version=1,people=2,options={},dishes=[
                     portions(CATALOG[k],2,2) for k in ("cucumber_egg","plain_rice")]))
    return state


def test_every_catalog_dish_is_resolvable_as_source_and_target():
    from app.v2 import explicit_replacement_source, explicit_replacement_target

    recipe_ids = list(CATALOG)
    for recipe_id, recipe in CATALOG.items():
        menu = {"dishes": [{"id": recipe_id}]}
        assert explicit_replacement_source(f"把{recipe.name}换成其他菜", menu) == recipe_id
        other_id = next(candidate for candidate in recipe_ids if candidate != recipe_id)
        assert explicit_replacement_target(f"把原菜换成{recipe.name}", other_id) == recipe.name
    for phrase in ("蒸蛋羹", "蛋羹", "水蒸蛋", "蒸鸡蛋", "鸡蛋羹", "家常蛋羹"):
        assert explicit_replacement_target(
            f"把清蒸鲈鱼换成{phrase}", "cantonese_steamed_fish"
        ) == "家常蒸水蛋"
    assert explicit_replacement_target(
        "把清蒸鲈鱼换成虾仁蛋羹", "cantonese_steamed_fish"
    ) == "虾仁蒸水蛋"


def test_filter_and_shopping_deltas():
    state = meal_state()
    options = alternatives(state,Preferences(),Swap(dish_id="cucumber_egg",ingredient_id="beef",
                           exclude_ingredients=["egg"]),None)["options"]
    assert 0 < len(options) <= 4
    for option in options:
        ingredients = {i.ingredient_id for i in CATALOG[option["id"]].ingredients}
        assert "beef" in ingredients and "egg" not in ingredients
        assert "牛肉" in option["reason"] and all(i["name"]!="牛肉" for i in option["added"])
        assert option["added"]
    assert not alternatives(state,Preferences(dietary_rules=["vegetarian"]),
                            Swap(dish_id="cucumber_egg",ingredient_id="beef"),None)["options"]
    assert all("wok" not in row["equipment"] for row in alternatives(state,Preferences(),
               Swap(dish_id="cucumber_egg",avoid_equipment=["wok"]),None)["options"])


def test_add_remove_reflow_portions_and_share_undo():
    state=meal_state()
    original=state["menu"]
    apply_add(state,"celery_beef",None)
    assert [dish["id"] for dish in state["menu"]["dishes"]] == ["cucumber_egg","plain_rice","celery_beef"]
    assert state["undo_swap"]["operation"] == "add" and not state["ready"]
    undo_swap(state,None)
    assert state["menu"]["dishes"] == original["dishes"] and state["ready"]

    apply_remove(state,"cucumber_egg",None)
    assert [dish["id"] for dish in state["menu"]["dishes"]] == ["plain_rice"]
    assert state["undo_swap"]["operation"] == "remove"
    undo_swap(state,None)
    assert state["menu"]["dishes"] == original["dishes"]


def test_touch_add_remove_and_refresh_candidates(tmp_path,monkeypatch):
    monkeypatch.setattr(store,"DB",tmp_path/"menu-changes.db")
    monkeypatch.setenv("REASONING_PROVIDER","mock")
    state=meal_state()
    store.put("v2:active",state)
    with TestClient(app) as client:
        version=dict(revision=0,preferences_version=1)
        first=client.post("/api/v2/candidates",json={**version,"mode":"add"}).json()
        assert first["mode"] == "add" and first["dish_id"] is None and first["options"]
        second=client.post("/api/v2/candidates",json={
            **version,"mode":"add","exclude_ids":[option["id"] for option in first["options"]],
        }).json()
        assert second["options"] and {row["id"] for row in first["options"]}.isdisjoint(
            row["id"] for row in second["options"]
        )

        target=first["options"][0]["id"]
        added=client.post("/api/v2/turn",json={
            **version,"action":"choose_add","target_id":target,
        }).json()
        assert target in {dish["id"] for dish in added["menu"]["dishes"]}
        removed=client.post("/api/v2/turn",json={
            "revision":added["revision"],"preferences_version":1,
            "action":"remove","dish_id":target,
        }).json()
        assert target not in {dish["id"] for dish in removed["menu"]["dishes"]}


def test_preview_select_stale_click_and_undo(tmp_path, monkeypatch):
    monkeypatch.setattr(store,"DB",tmp_path/"swap.db")
    monkeypatch.setenv("REASONING_PROVIDER","mock")
    state = meal_state()
    state["timeline"] = {"id":"original","version":1,"done":["cut"],"steps":[]}
    store.put("v2:active",state)
    version = dict(revision=0,preferences_version=1)
    with TestClient(app) as client:
        preview = client.post("/api/v2/alternatives",json={**version,"dish_id":"cucumber_egg"}).json()
        assert len(preview["options"]) == 4 and store.get("v2:active") == state
        target = preview["options"][0]["id"]
        choose = dict(**version,action="choose",dish_id="cucumber_egg",target_id=target)
        response = client.post("/api/v2/turn",json=choose)
        response.raise_for_status()
        updated = response.json()
        assert [d["id"] for d in updated["menu"]["dishes"]] == [target,"plain_rice"]
        assert not updated["ready"] and not updated["timeline"]
        assert updated["shopping"] == meal_reports(updated["menu"],state["items"])[0]
        assert client.post("/api/v2/turn",json=choose).status_code == 409
        restored = client.post("/api/v2/turn",json={**version,"revision":updated["revision"],"action":"undo"}).json()
        assert restored["menu"]["dishes"] == state["menu"]["dishes"] and restored["ready"]
        assert restored["timeline"]["done"] == ["cut"]
        assert restored["nutrition"] == meal_reports(state["menu"],state["items"])[1]

def test_chat_only_applies_an_explicit_target(tmp_path,monkeypatch):
    import json
    from app.llm_client import LLMClient

    monkeypatch.setattr(store,"DB",tmp_path/"chat.db")
    monkeypatch.setenv("REASONING_PROVIDER","mock")
    initial = meal_state()
    store.put("v2:active",initial)
    target = CATALOG["celery_beef"].name
    args = {"dish_id":"cucumber_egg","ingredient_id":"beef"}
    original_chat = LLMClient.chat
    async def chat(self,messages,tools=None):
        if tools and any(t["function"]["name"]=="replace_dish" for t in tools):
            return {"role":"assistant","content":None,"tool_calls":[{
                "id":"swap","type":"function","function":{"name":"replace_dish","arguments":json.dumps(args)}}]}
        return await original_chat(self,messages,tools)
    monkeypatch.setattr(LLMClient,"chat",chat)
    with TestClient(app) as client:
        preview = client.post("/api/v2/turn",json=dict(revision=0,preferences_version=1,text="把黄瓜炒蛋换成牛肉菜")).json()
        assert preview["menu"] == initial["menu"] and preview["swap_preview"]["options"]
        args["target_name"] = target
        chosen = client.post("/api/v2/turn",json=dict(revision=1,preferences_version=1,text="把黄瓜炒蛋换成"+target)).json()
        assert chosen["menu"]["dishes"][0]["id"] == "celery_beef" and chosen["undo_swap"]


def test_agent_routes_free_language_to_recommend_and_remove_tools(tmp_path,monkeypatch):
    import json
    from app.llm_client import LLMClient

    monkeypatch.setattr(store,"DB",tmp_path/"agent-menu-actions.db")
    monkeypatch.setenv("REASONING_PROVIDER","mock")
    store.put("v2:active",meal_state())
    original_chat=LLMClient.chat
    requested="recommend"

    async def chat(self,messages,tools=None):
        names=[tool["function"]["name"] for tool in tools or []]
        if requested=="recommend" and "recommend_dishes" in names:
            args={"mode":"add","ingredient_id":"beef"}
            name="recommend_dishes"
        elif requested=="remove" and "remove_dish" in names:
            args={"dish_id":"cucumber_egg"}
            name="remove_dish"
        else:
            return await original_chat(self,messages,tools)
        return {"role":"assistant","content":None,"tool_calls":[{
            "id":"menu-action","type":"function",
            "function":{"name":name,"arguments":json.dumps(args)},
        }]}

    monkeypatch.setattr(LLMClient,"chat",chat)
    with TestClient(app) as client:
        suggested=client.post("/api/v2/turn",json={
            "revision":0,"preferences_version":1,"text":"想再来个有牛肉的",
        }).json()
        assert suggested["swap_preview"]["mode"] == "add"
        assert all("beef" in {item.ingredient_id for item in CATALOG[row["id"]].ingredients}
                   for row in suggested["swap_preview"]["options"])
        requested="remove"
        removed=client.post("/api/v2/turn",json={
            "revision":suggested["revision"],"preferences_version":1,"text":"黄瓜炒蛋不想吃了，删掉吧",
        }).json()
        assert "cucumber_egg" not in {dish["id"] for dish in removed["menu"]["dishes"]}


def test_chat_applies_named_target_when_model_omits_target_name(tmp_path,monkeypatch):
    import json
    from app.llm_client import LLMClient

    monkeypatch.setattr(store,"DB",tmp_path/"named-target.db")
    monkeypatch.setenv("REASONING_PROVIDER","mock")
    initial = meal_state()
    store.put("v2:active",initial)
    args = {"dish_id":"cucumber_egg"}
    original_chat = LLMClient.chat

    async def chat(self,messages,tools=None):
        if tools and any(t["function"]["name"]=="replace_dish" for t in tools):
            return {"role":"assistant","content":None,"tool_calls":[{
                "id":"swap","type":"function",
                "function":{"name":"replace_dish","arguments":json.dumps(args)}}]}
        return await original_chat(self,messages,tools)

    monkeypatch.setattr(LLMClient,"chat",chat)
    with TestClient(app) as client:
        chosen = client.post("/api/v2/turn",json=dict(
            revision=0,preferences_version=1,
            text="把黄瓜炒蛋替换成番茄炒鸡蛋",
        )).json()
        assert chosen["menu"]["dishes"][0]["id"] == "tomato_egg"
        assert chosen["swap_preview"] is None and chosen["undo_swap"]


def test_chat_resolves_any_current_dish_and_reordered_target_name(tmp_path,monkeypatch):
    import json
    from app.llm_client import LLMClient

    monkeypatch.setattr(store,"DB",tmp_path/"dynamic-source.db")
    monkeypatch.setenv("REASONING_PROVIDER","mock")
    initial = meal_state()
    initial["menu"]["dishes"][0] = portions(CATALOG["green_pepper_pork"],2,2)
    store.put("v2:active",initial)
    original_chat = LLMClient.chat

    async def chat(self,messages,tools=None):
        if tools and any(t["function"]["name"]=="replace_dish" for t in tools):
            return {"role":"assistant","content":None,"tool_calls":[{
                "id":"swap","type":"function","function":{
                    "name":"replace_dish",
                    # Simulate a model selecting a stale/wrong source and omitting the target.
                    "arguments":json.dumps({"dish_id":"cucumber_egg"}),
                }}]}
        return await original_chat(self,messages,tools)

    monkeypatch.setattr(LLMClient,"chat",chat)
    with TestClient(app) as client:
        chosen = client.post("/api/v2/turn",json=dict(
            revision=0,preferences_version=1,
            text="把青椒肉丝换成蛋炒番茄",
        )).json()
        assert [dish["id"] for dish in chosen["menu"]["dishes"]] == ["tomato_egg","plain_rice"]


def test_chat_resolves_unique_partial_current_dish_name(tmp_path,monkeypatch):
    import json
    from app.llm_client import LLMClient

    monkeypatch.setattr(store,"DB",tmp_path/"partial-source.db")
    monkeypatch.setenv("REASONING_PROVIDER","mock")
    initial = meal_state()
    initial["menu"]["dishes"][0] = portions(CATALOG["cabbage"],2,2)
    store.put("v2:active",initial)
    original_chat = LLMClient.chat

    async def chat(self,messages,tools=None):
        if tools and any(t["function"]["name"]=="replace_dish" for t in tools):
            return {"role":"assistant","content":None,"tool_calls":[{
                "id":"swap","type":"function","function":{
                    "name":"replace_dish","arguments":json.dumps({"dish_id":"cucumber_egg"}),
                }}]}
        return await original_chat(self,messages,tools)

    monkeypatch.setattr(LLMClient,"chat",chat)
    with TestClient(app) as client:
        chosen = client.post("/api/v2/turn",json=dict(
            revision=0,preferences_version=1,
            text="把炒包菜换成清蒸鲈鱼",
        )).json()
        assert [dish["id"] for dish in chosen["menu"]["dishes"]] == ["cantonese_steamed_fish","plain_rice"]


def test_named_replacement_reports_allergen_conflict(tmp_path,monkeypatch):
    import json
    from app.llm_client import LLMClient

    monkeypatch.setattr(store,"DB",tmp_path/"allergen-swap.db")
    monkeypatch.setenv("REASONING_PROVIDER","mock")
    store.put("preferences",{"version":1,**Preferences(allergens=["egg"]).model_dump()})
    initial = meal_state()
    initial["menu"]["dishes"][0] = portions(CATALOG["green_pepper_pork"],2,2)
    store.put("v2:active",initial)
    original_chat = LLMClient.chat

    async def chat(self,messages,tools=None):
        if tools and any(t["function"]["name"]=="replace_dish" for t in tools):
            return {"role":"assistant","content":None,"tool_calls":[{
                "id":"swap","type":"function","function":{
                    "name":"replace_dish","arguments":json.dumps({"dish_id":"green_pepper_pork"}),
                }}]}
        return await original_chat(self,messages,tools)

    monkeypatch.setattr(LLMClient,"chat",chat)
    with TestClient(app) as client:
        response = client.post("/api/v2/turn",json=dict(
            revision=0,preferences_version=1,
            text="把青椒肉丝换成蛋炒番茄",
        ))
        assert response.status_code == 422
        assert response.json()["detail"] == "“番茄炒蛋”含有已设置的过敏原“蛋类”，不能加入餐单。"


def test_unknown_named_target_explains_and_opens_generic_choices(tmp_path,monkeypatch):
    import json
    from app.llm_client import LLMClient

    monkeypatch.setattr(store,"DB",tmp_path/"unknown-target.db")
    monkeypatch.setenv("REASONING_PROVIDER","mock")
    initial = meal_state()
    store.put("v2:active",initial)
    original_chat = LLMClient.chat

    async def chat(self,messages,tools=None):
        if tools and any(t["function"]["name"]=="replace_dish" for t in tools):
            return {"role":"assistant","content":None,"tool_calls":[{
                "id":"swap","type":"function","function":{
                    "name":"replace_dish","arguments":json.dumps({"dish_id":"cucumber_egg"}),
                }}]}
        return await original_chat(self,messages,tools)

    monkeypatch.setattr(LLMClient,"chat",chat)
    with TestClient(app) as client:
        result = client.post("/api/v2/turn",json=dict(
            revision=0,preferences_version=1,
            text="把黄瓜炒蛋换成火星料理",
        )).json()
        assert result["menu"] == initial["menu"]
        assert result["swap_preview"]["dish_id"] == "cucumber_egg"
        assert result["swap_preview"]["options"]
        assert result["messages"][-1]["content"] == (
            "菜谱库暂未收录“火星料理”。已为你列出其他合规候选，请在下方“挑一道替代菜”中选择。"
        )


def test_missing_source_dish_explains_before_any_tool_call(tmp_path,monkeypatch):
    from app.llm_client import LLMClient

    monkeypatch.setattr(store,"DB",tmp_path/"missing-source.db")
    monkeypatch.setenv("REASONING_PROVIDER","mock")
    initial = meal_state()
    store.put("v2:active",initial)

    async def should_not_call(self,messages,tools=None):
        raise AssertionError("invalid source should be rejected before calling the model")

    monkeypatch.setattr(LLMClient,"chat",should_not_call)
    with TestClient(app) as client:
        response = client.post("/api/v2/turn",json=dict(
            revision=0,preferences_version=1,
            text="把红烧肉换成清蒸鲈鱼",
        ))
        assert response.status_code == 422
        assert response.json()["detail"] == (
            "当前餐单中没有“红烧肉”，无法替换。当前餐单是：黄瓜炒蛋、白米饭。请填写其中一道菜。"
        )


def test_replace_without_named_source_is_not_misreported_as_missing():
    from app.v2 import replacement_source_text

    assert replacement_source_text("我想换成清蒸鲈鱼") is None
    assert replacement_source_text("换成清蒸鲈鱼") is None
    assert replacement_source_text("清炒包菜换成清蒸鲈鱼") == "清炒包菜"


def test_inventory_reports_allergen_conflict(tmp_path,monkeypatch):
    monkeypatch.setattr(store,"DB",tmp_path/"allergen-inventory.db")
    monkeypatch.setenv("REASONING_PROVIDER","mock")
    store.put("preferences",{"version":1,**Preferences(allergens=["egg"]).model_dump()})
    with TestClient(app) as client:
        response = client.post("/api/v2/turn",json=dict(
            revision=0,preferences_version=1,text="再加两个鸡蛋",
        ))
        assert response.status_code == 422
        assert response.json()["detail"] == "检测到食材“鸡蛋”含有已设置的过敏原“蛋类”，已停止添加。"
