import json
import os
import re
from uuid import uuid4
from typing import Literal
from fastapi import APIRouter, HTTPException, Request
from pydantic import Field, ValidationError
from . import store, v2_state
from .cooking import Kitchen, schedule
from .domain import Preferences, Strict, PANTRY_PROMPT, INGREDIENTS
from .llm_client import LLMClient, LLMError
from .meal import interpret, recognize_ingredients, respond_to_request
from .replacements import (Swap, Recommendation, alternatives, recommendations,
                           apply_swap, apply_add, apply_remove, undo_swap)
from .menu import CATALOG, MenuOptions, make_menu, meal_reports

router=APIRouter(prefix="/api/v2")

class Versioned(Strict):
    session_id:str = v2_state.DEFAULT
    revision:int = Field(ge=0)
    preferences_version:int

class Turn(Versioned):
    text:str=Field(default="",max_length=12000)
    image_id:str|None=None
    action:Literal["chat","clarify","replace","choose","choose_add","remove","undo","confirm","ready","schedule","replan"]="chat"
    dish_id:str|None=None
    target_id:str|None=None
    question:str|None=Field(default=None,max_length=1000)
    choice:str|None=Field(default=None,max_length=80)

class Settings(Versioned):
    kitchen:Kitchen

class Progress(Versioned):
    timeline_id:str
    done:bool

class SingleStepProgress(Progress):
    step_id:str

class GroupProgress(Progress):
    step_ids:set[str] = Field(min_length=1)

class Preview(Versioned):
    dish_id:str

class CandidatePreview(Versioned):
    mode:Literal["replace","add"]
    dish_id:str|None=None
    ingredient_id:str|None=None
    exclude_ingredients:list[str]=Field(default_factory=list,max_length=20)
    avoid_equipment:list[str]=Field(default_factory=list,max_length=10)
    quick:bool=False
    exclude_ids:list[str]=Field(default_factory=list,max_length=20)

@router.post("/alternatives")
def preview(body:Preview):
    state=current(body)
    if not state["menu"] or body.dish_id not in {d["id"] for d in state["menu"]["dishes"]}:
        raise HTTPException(409,"请选择当前餐单中的菜")
    prefs=Preferences.model_validate({k:v for k,v in store.preferences().items() if k!="version"})
    return alternatives(state,prefs,Swap(dish_id=body.dish_id),store.get("v2:kitchen"))

@router.post("/candidates")
def candidates(body:CandidatePreview):
    state=current(body)
    if not state["menu"]:
        raise HTTPException(409,"请先生成餐单")
    if body.mode=="replace" and body.dish_id not in {d["id"] for d in state["menu"]["dishes"]}:
        raise HTTPException(409,"请选择当前餐单中的菜")
    prefs=Preferences.model_validate({k:v for k,v in store.preferences().items() if k!="version"})
    request=Recommendation(mode=body.mode,dish_id=body.dish_id,ingredient_id=body.ingredient_id,
                           exclude_ingredients=body.exclude_ingredients,
                           avoid_equipment=body.avoid_equipment,quick=body.quick)
    result=recommendations(state,prefs,request,store.get("v2:kitchen"),set(body.exclude_ids))
    if not result["options"] and body.exclude_ids:
        result=recommendations(state,prefs,request,store.get("v2:kitchen"))
    return result

def current(body):
    state=v2_state.active(body.session_id)
    if (state["revision"],state["preferences_version"])!=(body.revision,body.preferences_version):
        raise HTTPException(409,"餐单已变化，请刷新")
    return state

@router.get("/sessions")
def sessions():
    return v2_state.list_sessions()

@router.post("/sessions",status_code=201)
def create_session():
    return v2_state.new_session()

def question_options(state):
    result = {}
    saved = state.get("question_options", {})
    for question in state["questions"]:
        match = re.search(r"(?:^|[：:，,])(?:是|可能是)?([^？?，,：:]{1,15}?)(?:还是|或是)([^？?，,：:]{1,15})[？?。]?$", question)
        legacy_options = [match[1].rsplit("是",1)[-1], match[2]] if match else []
        options = saved.get(question) or legacy_options
        result[question] = list(dict.fromkeys(option.strip() for option in options if 0 < len(option.strip()) <= 80))
    return result


@router.get("/current")
def get_current(session_id:str=v2_state.DEFAULT):
    state=v2_state.active(session_id)
    return {**state,"question_options":question_options(state),"kitchen":store.get("v2:kitchen")}

@router.put("/kitchen")
def configure(body:Settings):
    state=current(body)
    state["timeline"]=None
    return v2_state.save(state,body.revision,body.kitchen.model_dump())

@router.put("/progress")
def progress(body:SingleStepProgress|GroupProgress):
    state=v2_state.active(body.session_id)
    timeline=state["timeline"]
    if state["preferences_version"]!=body.preferences_version or not timeline or timeline["id"]!=body.timeline_id:
        raise HTTPException(409,"时间线已更新")
    steps={s["id"]:s for s in timeline["steps"]}
    selected=body.step_ids if isinstance(body,GroupProgress) else {body.step_id}
    if selected-steps.keys():
        raise HTTPException(404,"步骤不存在")
    done=set(timeline["done"])
    updated=done|selected if body.done else done-selected
    if updated==done:
        return state
    if body.revision!=state["revision"]:
        raise HTTPException(409,"进度已更新，请刷新")
    if body.done:
        added=updated-done
        if any(parent not in updated for step in added for parent in steps[step]["after"]):
            raise HTTPException(409,"请先完成前置步骤")
    else:
        removed=done-updated
        if any(parent in removed for step in updated for parent in steps[step]["after"]):
            raise HTTPException(409,"请先撤销后续步骤")
    timeline["done"]=sorted(updated)
    return v2_state.save(state,body.revision)

HELP={
 "recognize_ingredients":"识别上传的图片",
 "write_inventory":"保存这条消息中的食材及身份澄清。工具直接读取照片和原始消息，请传空对象 {}。",
 "compose_menu":"按人数和用户明确要求生成整餐。people、dishes 为整数；staple、soup 只能是 true 或 false。dishes 不含白饭，包含汤。",
 "replace_dish":"比较替代菜，指定原菜 ID。可选主要食材、排除食材、避用设备或快手。仅用户点名目标菜时传 target_name 中文菜名",
 "recommend_dishes":"用户想增加菜、泛化推荐或未指定目标菜时生成候选。mode 是 add 或 replace；替换时必须给当前餐单 dish_id。可按主要食材、排除食材、设备或快手筛选。",
 "add_dish":"把用户明确点名的目标菜加入当前餐单。target_name 使用菜谱中文名。",
 "remove_dish":"从当前餐单删除用户明确点名的菜，dish_id 必须来自当前餐单。",
 "choose_dish":"应用用户选中的替代菜",
 "undo_swap":"撤销上次餐单修改",
 "generate_shopping_list":"计算整餐采买和余量未知项",
 "analyze_nutrition":"计算整餐及每人营养",
 "confirm_menu":"仅在用户明确选定当前餐单并决定做这些菜时调用。",
 "confirm_ready":"仅在用户明确表示当前餐单食材已经备齐时调用",
 "generate_timeline":"按已确认餐单和厨房配置生成时间线",
}

ALLERGEN_LABELS = {
    "egg": "蛋类", "soy": "大豆", "wheat": "小麦", "milk": "乳制品",
    "peanut": "花生", "fish": "鱼类", "shellfish": "甲壳类", "sesame": "芝麻",
}
NAME_ALIASES = (("西红柿", "番茄"), ("鸡蛋", "蛋"), ("西蓝花", "西兰花"))


def normalize_dish_name(value):
    value = re.sub(r"[\s，。！？,.!?、]", "", value)
    value = re.sub(r"^(?:请)?(?:把|将)", "", value)
    value = re.sub(r"(?:这道菜)?(?:可以吗|行吗|好吗|吧|吗|呀|啊)$", "", value)
    for old, new in NAME_ALIASES:
        value = value.replace(old, new)
    return value


def resolve_dish_name(fragment, recipes):
    target = normalize_dish_name(fragment)
    exact = [recipe.name for recipe in recipes if normalize_dish_name(recipe.name) in target]
    if exact:
        return max(exact, key=len)
    partial = [recipe.name for recipe in recipes
               if len(target) >= 2 and target in normalize_dish_name(recipe.name)]
    if len(partial) == 1:
        return partial[0]
    reordered = [recipe.name for recipe in recipes
                 if sorted(normalize_dish_name(recipe.name)) == sorted(target)]
    if len(reordered) == 1:
        return reordered[0]
    mentioned = {
        ingredient_id for ingredient_id, meta in INGREDIENTS.items()
        if normalize_dish_name(meta["name"]) in target
    }
    semantic_hint = target
    for ingredient_id in mentioned:
        semantic_hint = semantic_hint.replace(normalize_dish_name(INGREDIENTS[ingredient_id]["name"]), "")
    semantic_hint = re.sub(r"(?:一道)?(?:菜品|料理|菜)", "", semantic_hint)
    if mentioned and not semantic_hint:
        return None
    candidates = []
    target_chars = set(target)
    for recipe in recipes:
        featured = {
            item.ingredient_id for item in recipe.ingredients
            if not item.optional and item.role != "seasoning"
        }
        if mentioned and not mentioned <= featured:
            continue
        name = normalize_dish_name(recipe.name)
        corpus = normalize_dish_name("".join([recipe.name, *recipe.tags, *recipe.steps]))
        name_coverage = len(target_chars & set(name)) / max(1, len(target_chars))
        corpus_coverage = len(target_chars & set(corpus)) / max(1, len(target_chars))
        extra_featured = len(featured - mentioned) if mentioned else 0
        score = .65 * name_coverage + .35 * corpus_coverage - .08 * extra_featured
        candidates.append((score, recipe.name))
    candidates.sort(reverse=True)
    if candidates and candidates[0][0] >= .65 and (
            len(candidates) == 1 or candidates[0][0] - candidates[1][0] >= .04):
        return candidates[0][1]
    return None


def replacement_target_text(text):
    match = re.search(r"(?:替换|换|改)\s*(?:成|为)\s*(.+)", text)
    return match.group(1).strip() if match else None


def replacement_source_text(text):
    match = re.search(r"(?:把|将)\s*(.+?)\s*(?:替换|换|改)\s*(?:成|为)", text)
    if not match:
        match = re.match(r"\s*(.+?)\s*(?:替换|换|改)\s*(?:成|为)", text)
    if not match:
        return None
    source = match.group(1).strip()
    return None if source in {"我", "我想", "想", "请", "请你", "帮我", "麻烦"} else source


def explicit_replacement_source(text, menu):
    source = replacement_source_text(text)
    if not source or not menu:
        return None
    dishes = [CATALOG[dish["id"]] for dish in menu["dishes"]]
    name = resolve_dish_name(source, dishes)
    return next((dish.id for dish in dishes if dish.name == name), None)


def allergen_message(recipe, prefs):
    allergens = sorted({allergen for item in recipe.ingredients
                        for allergen in INGREDIENTS[item.ingredient_id]["allergens"]
                        if allergen in prefs.allergens})
    if not allergens:
        return None
    labels = "、".join(ALLERGEN_LABELS.get(allergen, allergen) for allergen in allergens)
    return f"“{recipe.name}”含有已设置的过敏原“{labels}”，不能加入餐单。"


def input_allergen_message(text, prefs):
    conflicts = []
    for ingredient_id, meta in INGREDIENTS.items():
        allergens = sorted(set(meta["allergens"]) & set(prefs.allergens))
        if meta["name"] in text and allergens:
            conflicts.append((meta["name"], allergens))
    if not conflicts:
        return None
    foods = "、".join(name for name, _ in conflicts)
    allergens = sorted({allergen for _, values in conflicts for allergen in values})
    labels = "、".join(ALLERGEN_LABELS.get(allergen, allergen) for allergen in allergens)
    return f"检测到食材“{foods}”含有已设置的过敏原“{labels}”，已停止添加。"

def menu_confirmed(state):
    return state.get("confirmed", state["ready"])


def menu_summary(menu):
    if not menu:
        return None
    return {"people":menu["people"],"dishes":[
        {k:dish[k] for k in ("id","name","course")} for dish in menu["dishes"]]}


def explicit_replacement_target(text, source_id):
    """Resolve a dish explicitly named after 换成/替换为 without relying on the model."""
    target = replacement_target_text(text)
    if not target:
        return None
    return resolve_dish_name(target, [
        recipe for recipe in CATALOG.values() if recipe.id != source_id
    ])


def schema(name,state):
    params={"type":"object","properties":{},"additionalProperties":False}
    if name=="compose_menu":
        params=MenuOptions.model_json_schema()
    if name=="replace_dish":
        params=Swap.model_json_schema()
        params["properties"]["ingredient_id"]["description"]="使用食材库 ID，例如 beef、tofu、egg"
        params["properties"]["dish_id"]["enum"]=[d["id"] for d in state["menu"]["dishes"]]
    if name=="recommend_dishes":
        params=Recommendation.model_json_schema()
        params["properties"]["dish_id"]["enum"]=[d["id"] for d in state["menu"]["dishes"]]
    if name=="add_dish":
        params={"type":"object","properties":{"target_name":{"type":"string"}},
                "required":["target_name"],"additionalProperties":False}
    if name=="remove_dish":
        params={"type":"object","properties":{"dish_id":{"type":"string","enum":[d["id"] for d in state["menu"]["dishes"]]}},
                "required":["dish_id"],"additionalProperties":False}
    return {"type":"function","function":{"name":name,"description":HELP[name],"parameters":params}}

def bound_call(name):
    return {"role":"assistant","content":None,"tool_calls":[{
        "id":"local-"+uuid4().hex,"type":"function","function":{"name":name,"arguments":"{}"},
    }]}


def requested_menu_options(options, args):
    valid = {key:value for key,value in args.items() if key in MenuOptions.model_fields}
    try:
        return MenuOptions.model_validate({**options.model_dump(),**valid})
    except ValidationError as error:
        for problem in error.errors():
            valid.pop(problem["loc"][0], None)
        return MenuOptions.model_validate({**options.model_dump(),**valid})


def apply_food_choice(state, question, choice):
    options = question_options(state)
    if question not in options or (choice is not None and choice not in options[question]):
        raise HTTPException(422,"请选择当前问题中的食材或跳过")
    state["questions"].remove(question)
    state["question_options"]=question_options(state)
    if choice is not None:
        key = next((key for key,item in INGREDIENTS.items() if item["name"]==choice), None)
        if key:
            existing = next((item for item in state["items"] if item["ingredient_id"]==key),None)
            if not existing:
                state["items"].append(dict(ingredient_id=key,amount=None,unit="piece"))
            elif existing["amount"]==0:
                existing.update(amount=None,unit="piece")
            state.setdefault("preferred_foods",[]).append(key)
        elif choice not in state["extra_foods"]:
            state["extra_foods"].append(choice)
    if not state["questions"] and not state["items"] and not state["extra_foods"]:
        state["questions"]=["手边有哪些可以用的食材？"]


async def assistant_turn(state,text,*,body,report=None):
    prefs=Preferences.model_validate({k:v for k,v in store.preferences().items() if k!="version"})
    kitchen=store.get("v2:kitchen")
    old=state["menu"]
    supplementing=bool(old and menu_confirmed(state) and not state["ready"])
    if body.action=="chat" and old:
        source_text=replacement_source_text(text)
        if source_text and not explicit_replacement_source(text,old):
            current="、".join(dish["name"] for dish in old["dishes"])
            raise HTTPException(
                422,
                f"当前餐单中没有“{source_text}”，无法替换。当前餐单是：{current}。请填写其中一道菜。",
            )
    if body.action not in ("chat","clarify","replan") and not old:
        raise HTTPException(409,"请先生成餐单")
    if state["questions"] and body.action not in ("chat","clarify"):
        raise HTTPException(409,"请先确认食材身份")
    if body.action=="schedule" and (not state["ready"] or not kitchen):
        raise HTTPException(409,"请先确认食材备齐并配置厨房")
    if body.action in ("replace","choose","remove") and body.dish_id not in [d["id"] for d in old["dishes"]]:
        raise HTTPException(409,"请选择当前餐单中的菜")
    trigger={"confirm":"就做这套餐单，请告诉我需要买什么，以及这一餐的营养。","replace":"换这道菜 "+(CATALOG[body.dish_id].name if body.dish_id in CATALOG else ""),"ready":"这套餐单的食材已经备齐了。",
             "schedule":"使用已保存的厨房配置生成时间线。","replan":"按最新用餐人数和饮食偏好重新配餐。"}
    if body.action=="choose":
        if body.target_id not in CATALOG:
            raise HTTPException(422,"请选择有效的替代菜")
        trigger["choose"]=f"把{CATALOG[body.dish_id].name}换成{CATALOG[body.target_id].name}"
    if body.action=="choose_add":
        if body.target_id not in CATALOG:
            raise HTTPException(422,"请选择有效的候选菜")
        trigger["choose_add"]=f"在当前餐单增加{CATALOG[body.target_id].name}"
    if body.action=="remove":
        trigger["remove"]=f"从当前餐单删除{CATALOG[body.dish_id].name}"
    if body.action=="undo" and not state.get("undo_swap"):
        raise HTTPException(409,"当前没有可撤销的换菜")
    if body.action=="clarify":
        apply_food_choice(state,body.question,body.choice)
        trigger["clarify"]=f"{body.question} → {body.choice or '跳过'}"
    trigger["undo"]="撤销刚才的餐单修改"
    text=text or trigger.get(body.action,"请根据照片安排一餐")
    if body.action=="clarify" and state["questions"]:
        state["messages"].append({"role":"user","content":text})
        return v2_state.save(state,body.revision)
    policy=("你是灶边整餐助手。用户报食材或澄清时调用write_inventory，图片先识别。仅身份或过敏有歧义时追问，"
            "用户说一块、一把、一些，表示该食材可直接入菜；无需称重、换算或确认是否够。依照当前请求给compose_menu参数：people人数、staple主食、soup汤、dishes菜数。"
            "用户补充食材先写库存。选定餐单后的备料阶段仅更新库存与采购情况；用户明确要求重选餐单时再调用compose_menu。"
            "未选定餐单时，优先安排使用新食材的合规菜。没有入选的食材不要归因于重量不明。补充库存后保留上一餐偏好。"
            "用户明确点名新增菜时调用add_dish；只说增加一道、推荐一下、想吃某类食材时调用recommend_dishes(mode=add)。用户明确点名删除当前菜时调用remove_dish；未说明删哪道时询问。"
            "用户明确点名替换目标时调用replace_dish；只说换掉某道、想换一道或提出牛肉、面食、快手等限制时调用recommend_dishes。替换却未说明原菜时先询问，不得猜测。想换成豆腐时ingredient_id用tofu。"
            "推荐工具按本轮要求填写ingredient_id、exclude_ingredients、avoid_equipment、quick。候选只供选择，勿称已修改餐单。首次配餐只介绍菜名、搭配和人数，并邀请用户确定餐单。确认整餐后才调用清单及营养工具，并用简洁 Markdown 汇报采购和每人营养，标明估算及未覆盖项。不要逐项报食材克数或列出库存量。"
            "仅在用户明确表示食材已备齐时调用confirm_ready。厨房未设置就提示配置。时间线生成后简述总时长和并行安排。"
            "整套菜单以最新工具结果 dishes 数组为准，换下的菜不再呈现。食材份数是分享份量。营养未覆盖项不按零处理。不要仅在口头声称已完成工具操作。遵守过敏忌口限制，不推荐菜单外的配料。"+PANTRY_PROMPT)
    context={"偏好":prefs.model_dump(),"当前库存":state["items"],"未决问题":state["questions"],
             "候选菜":[{"id":x["id"],"name":x["name"]} for x in (state.get("swap_preview") or {}).get("options",[])],"当前菜单":menu_summary(old),"已确定餐单":menu_confirmed(state),"食材备齐":state["ready"],"厨房":kitchen,"有图片":bool(body.image_id)}
    messages=[{"role":"system","content":policy},{"role":"system","content":json.dumps(context,ensure_ascii=False)}]
    messages.extend({k:m[k] for k in ("role","content")} for m in state["messages"][-12:])
    messages.append({"role":"user","content":text})
    client=LLMClient()
    if (client.mode=="mock" and os.getenv("OFFLINE_DEMO_MENU","0")=="1" and old
            and body.action=="chat" and body.text.strip() and not body.image_id):
        content=("当前为离线界面测试，不执行自然语言指令，也不会重新随机配餐。"
                 "请使用菜品卡片上的“换这道”“删除”、“添加一道菜”或“换一批”测试餐单操作。")
        state["messages"].extend([{"role":"user","content":text},
                                  {"role":"assistant","content":content}])
        return v2_state.save(state,body.revision)
    outputs={}
    pending=[]
    if body.image_id:
        pending=["recognize_ingredients","write_inventory"]
    elif body.action=="clarify":
        if not state["questions"]:
            pending=(["generate_shopping_list","analyze_nutrition"] if supplementing else ["compose_menu"])
    elif body.action!="chat":
        pending=[{"confirm":"confirm_menu","ready":"confirm_ready","schedule":"generate_timeline","replace":"replace_dish","choose":"choose_dish","choose_add":"add_dish","remove":"remove_dish","undo":"undo_swap","replan":"compose_menu"}[body.action]]
    for iteration in range(12):
        names=pending[:1] if pending else []
        if not outputs and not pending and body.action!="clarify":
            names=["write_inventory"]
            if not state["questions"]:
                names.append("compose_menu")
                if old:
                    names.extend(["replace_dish","recommend_dishes","add_dish","remove_dish","confirm_menu","confirm_ready"])
                    if state.get("undo_swap"):
                        names.append("undo_swap")
        prompt=messages
        if not names and not menu_confirmed(state):
            prompt=[*messages,{"role":"system","content":"当前餐单还未确定。此轮只介绍菜名、搭配和人数，或回答选菜。请勿列出缺少的食材、采购建议或营养，即使作为附注也留到用户选定餐单后。"}]
        elif not names and any(tool in outputs for tool in ("choose_dish","replace_dish","recommend_dishes","add_dish","remove_dish","undo_swap")):
            prompt=[*messages,{"role":"system","content":"这是餐单增减或换菜交互。候选在餐单下方。请简述候选或实际变动。只有餐单已确定时才提采购和营养。"}]
        first=pending[0] if pending else None
        missing_target=(outputs.get("replace_dish") or {}).get("未收录目标菜")
        if not names and missing_target:
            reply={"role":"assistant","content":
                   f"菜谱库暂未收录“{missing_target}”。已为你列出其他合规候选，请在下方“挑一道替代菜”中选择。"}
        elif (body.image_id and first in ("recognize_ingredients","write_inventory")
                or first=="compose_menu" and (body.action=="clarify" or body.image_id and not body.text.strip())):
            reply=bound_call(first)
        else:
            reply=await client.chat(prompt,[schema(n,state) for n in names] or None)
            if first=="compose_menu":
                eligible=[call for call in reply.get("tool_calls") or [] if call["function"]["name"]==first]
                reply={**reply,"tool_calls":eligible[:1]} if eligible else bound_call(first)
        calls=(reply.get("tool_calls") or []) if names else []
        if not calls:
            content=reply.get("content")
            if pending or not isinstance(content,str) or not content.strip():
                messages.append({"role":"user","content":"请先完成必需的工具操作，再回复。"})
                continue
            if client.mode!="mock" and (prefs.allergens or prefs.dietary_rules or prefs.excluded_ingredient_ids):
                review=await client.chat([{"role":"system","content":"审核饮食建议是否符合限制，仅回复 PASS 或 BLOCK："+prefs.model_dump_json()},
                                          {"role":"user","content":content}])
                if (review.get("content") or "").strip()!="PASS":
                    messages.extend([reply,{"role":"user","content":"按限制修正建议。"}])
                    continue
            state["messages"].extend([{"role":"user","content":text,"image":body.image_id},{"role":"assistant","content":content}])
            state["question_options"]=question_options(state)
            return v2_state.save(state,body.revision)
        messages.append(reply)
        for index,call in enumerate(calls):
            fn=call["function"]
            name=fn["name"]
            event_id=f"{iteration}-{index}"
            try:
                if name not in names or (pending and pending[0]!=name) or (not pending and outputs):
                    raise ValueError("当前阶段无法使用此工具")
                # Bound tools read the request and session, never model-supplied payloads.
                args={}
                if name in ("compose_menu","replace_dish","recommend_dishes","add_dish","remove_dish"):
                    try:
                        args=json.loads(fn["arguments"])
                    except (TypeError, ValueError):
                        if name not in ("compose_menu",):
                            raise
                    if not isinstance(args,dict):
                        args={}
                if report:
                    report("tool",id=event_id,name=name,status="running")
                next_tools=[]
                if name=="recognize_ingredients":
                    output=await recognize_ingredients(body.image_id)
                elif name=="write_inventory":
                    conflict=input_allergen_message(body.text,prefs) if body.text else None
                    if conflict:
                        if report:
                            report("tool",id=event_id,name=name,status="failed")
                        raise HTTPException(422,conflict)
                    vision=outputs.get("recognize_ingredients",{})
                    previous={i["ingredient_id"]:i for i in state["items"]}
                    items={**previous, **{i["ingredient_id"]:i for i in vision.get("items",[])}}
                    choices={entry["question"]:entry["options"] for entry in vision.get("choices",[])}
                    state["question_options"]={**state.get("question_options",{}),**choices}
                    questions=list(dict.fromkeys(state["questions"]+vision.get("uncertain",[])+list(choices)))
                    state["extra_foods"]=list(dict.fromkeys(state["extra_foods"]+vision.get("extra_foods",[])))
                    offline_demo=(client.mode=="mock" and os.getenv("OFFLINE_DEMO_MENU","0")=="1"
                                  and bool(body.text) and not vision and not old)
                    if body.text and not offline_demo:
                        change=await interpret(body.text,list(items.values()),state["extra_foods"],questions)
                        if change.intent=="inventory":
                            items={i.ingredient_id:i.model_dump() for i in change.items}
                            questions=change.questions
                            state["extra_foods"]=change.extra_foods
                        elif not vision:
                            outputs[name]={"库存未变更":True}
                            messages.append({"role":"tool","tool_call_id":call["id"],
                                             "content":json.dumps(outputs[name],ensure_ascii=False)})
                            if report:
                                report("tool",id=event_id,name=name,status="completed")
                            continue
                    state.update(items=list(items.values()),questions=questions)
                    state["preferred_foods"]=[
                        key for key,item in items.items() if item["amount"]!=0
                        and (previous.get(key)!=item or INGREDIENTS[key]["name"] in body.text)
                    ]
                    if old:
                        state["prior_options"]=old["options"]
                    if (not offline_demo and not state["items"] and not state["extra_foods"]
                            and not state["questions"]):
                        state["questions"]=["手边有哪些可以用的食材？"]
                    state.update(swap_preview=None,undo_swap=None,ready=False,timeline=None,shopping=None,nutrition=None)
                    if not supplementing:
                        state.update(menu=None,confirmed=False)
                    output={"库存":state["items"],"其他":state["extra_foods"],"需澄清身份":state["questions"]}
                    if offline_demo:
                        output.update(离线演示=True,说明="已跳过自然语言识别并随机生成示例餐单")
                    if not state["questions"]:
                        next_tools=(["generate_shopping_list","analyze_nutrition"] if supplementing else ["compose_menu"])
                elif name in ("choose_dish","replace_dish"):
                    if body.action in ("replace","choose"):
                        args["dish_id"]=body.dish_id
                    if name=="choose_dish":
                        args["target_name"]=CATALOG[body.target_id].name
                    requested_source=(explicit_replacement_source(body.text,old)
                                      if name=="replace_dish" and body.action=="chat" else None)
                    if requested_source:
                        args["dish_id"]=requested_source
                    raw_target=(replacement_target_text(body.text)
                                if name=="replace_dish" and body.action=="chat" else None)
                    requested_target=(explicit_replacement_target(body.text,args.get("dish_id"))
                                      if name=="replace_dish" and body.action=="chat" else None)
                    if requested_target:
                        args["target_name"]=requested_target
                        target=next(recipe for recipe in CATALOG.values() if recipe.name==requested_target)
                        conflict=allergen_message(target,prefs)
                        if conflict:
                            if report:
                                report("tool",id=event_id,name=name,status="failed")
                            raise HTTPException(422,conflict)
                    swap=Swap.model_validate(args)
                    preview=alternatives(state,prefs,swap,kitchen)
                    previous=state.get("swap_preview") or {}
                    ordinal_choice=any(
                        previous.get("dish_id")==swap.dish_id and option["name"]==swap.target_name
                        and any(token in body.text for token in (f"第{index}","第"+"一二三"[index-1]))
                        for index,option in enumerate(previous.get("options",[]),1)
                    )
                    explicit=(body.action=="chat" and not state["timeline"] and swap.target_name
                              and (requested_target==swap.target_name
                                   or swap.target_name in body.text or ordinal_choice))
                    if preview["options"] and (name=="choose_dish" or explicit):
                        target=preview["options"][0]
                        apply_swap(state,swap.dish_id,target["id"],kitchen)
                        output={"已换成":target["name"],"原菜":CATALOG[swap.dish_id].name}
                        if menu_confirmed(state):
                            next_tools=["generate_shopping_list","analyze_nutrition"]
                    else:
                        state["swap_preview"]=preview
                        output={"尚未换菜":True,"候选":[option["name"] for option in preview["options"]],"已有时间线":bool(state["timeline"])}
                        if raw_target and not requested_target:
                            output["未收录目标菜"]=raw_target
                elif name=="recommend_dishes":
                    request=Recommendation.model_validate(args)
                    preview=recommendations(state,prefs,request,kitchen)
                    state["swap_preview"]=preview
                    output={"候选模式":request.mode,"候选":[option["name"] for option in preview["options"]]}
                elif name=="add_dish":
                    if body.action=="choose_add":
                        args["target_name"]=CATALOG[body.target_id].name
                    target_name=resolve_dish_name(str(args.get("target_name","")),CATALOG.values())
                    if not target_name:
                        raise ValueError("菜谱库中没有这道菜，请先查看候选")
                    target=next(recipe for recipe in CATALOG.values() if recipe.name==target_name)
                    conflict=allergen_message(target,prefs)
                    if conflict:
                        if report:
                            report("tool",id=event_id,name=name,status="failed")
                        raise HTTPException(422,conflict)
                    apply_add(state,target.id,kitchen)
                    output={"已增加":target.name}
                    if menu_confirmed(state):
                        next_tools=["generate_shopping_list","analyze_nutrition"]
                elif name=="remove_dish":
                    if body.action=="remove":
                        args["dish_id"]=body.dish_id
                    source=args.get("dish_id")
                    if source not in {dish["id"] for dish in state["menu"]["dishes"]}:
                        raise ValueError("请选择当前餐单中的菜")
                    removed=CATALOG[source].name
                    apply_remove(state,source,kitchen)
                    output={"已删除":removed}
                    if menu_confirmed(state):
                        next_tools=["generate_shopping_list","analyze_nutrition"]
                elif name=="undo_swap":
                    undo_swap(state,kitchen)
                    output={"已恢复餐单":menu_summary(state["menu"])}
                    if menu_confirmed(state):
                        next_tools=["generate_shopping_list","analyze_nutrition"]
                elif name=="compose_menu":
                    if state["questions"]:
                        raise ValueError("先澄清食材身份")
                    options=MenuOptions.model_validate((old or {}).get("options",state.get("prior_options",{})))
                    if body.action=="replan":
                        args["people"]=prefs.servings
                    options=requested_menu_options(options,args)
                    output=make_menu(state["items"],prefs,options,(old or {}).get("version",0)+1,
                                     preferred=state.get("preferred_foods",[]),
                                     randomize=bool((outputs.get("write_inventory") or {}).get("离线演示")))
                    state.update(swap_preview=None,undo_swap=None,menu=output,confirmed=False,ready=False,
                                 timeline=None,shopping=None,nutrition=None)
                    output=menu_summary(output)
                elif name=="confirm_menu":
                    state["confirmed"]=True
                    output={"已确定餐单":menu_summary(state["menu"])}
                    next_tools=["generate_shopping_list","analyze_nutrition"]
                elif name in ("generate_shopping_list","analyze_nutrition"):
                    shopping,nutrition=meal_reports(state["menu"],state["items"])
                    key,output=("shopping",shopping) if name=="generate_shopping_list" else ("nutrition",nutrition)
                    state[key]=output
                    if name=="generate_shopping_list":
                        output={"待买食材":[row["name"] for row in shopping["buy"]]}
                elif name=="confirm_ready":
                    state["undo_swap"]=None
                    if not menu_confirmed(state):
                        next_tools=["generate_shopping_list","analyze_nutrition"]
                    state["confirmed"]=True
                    state["ready"]=True
                    output={"食材备齐":True,"需要配置厨房":not kitchen}
                    if kitchen and not state["timeline"]:
                        next_tools.append("generate_timeline")
                else:
                    if not state["ready"] or not kitchen:
                        raise ValueError("请先确认食材备齐并配置厨房")
                    try:
                        timeline=state["timeline"] or schedule(state["menu"],Kitchen.model_validate(kitchen),state["items"])
                    except ValueError as exc:
                        output={"厨房冲突":str(exc)}
                    else:
                        state["timeline"]=timeline
                        output={"总分钟":timeline["minutes"],"步骤":[[t["start"],t["end"],t["dish"],t["action"]] for t in timeline["steps"]]}
                outputs[name]=output
                if pending and pending[0]==name:
                    pending.pop(0)
                pending.extend(next_tools)
                if report:
                    report("tool",id=event_id,name=name,status="completed")
            except (TypeError,ValueError) as exc:
                output={"error":str(exc)}
                if report:
                    report("tool",id=event_id,name=name,status="failed")
                # An impossible menu should be explained rather than retried forever.
                if isinstance(exc,ValueError) and str(exc).startswith("当前饮食限制"):
                    pending.clear()
                    outputs[name]=output
            messages.append({"role":"tool","tool_call_id":call["id"],"content":json.dumps(output,ensure_ascii=False)})
            if name=="write_inventory" and body.image_id and state["questions"] and not pending:
                state["messages"].append({"role":"user","content":text,"image":body.image_id})
                state["question_options"]=question_options(state)
                return v2_state.save(state,body.revision)
    raise LLMError("助手未完成本轮操作，请重试")

@router.post("/turn")
async def turn(body:Turn,request:Request):
    state=current(body)
    if not body.text.strip() and not body.image_id and body.action=="chat":
        raise HTTPException(422,"请发送食材或问题")
    return await respond_to_request(request,state,body.text,runner=assistant_turn,body=body)
