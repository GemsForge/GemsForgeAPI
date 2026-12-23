import json
# Raise VERSION with every change to the questions. Keep the older versions listed while their answers still fit.
VERSION="1.2.0"
SUPPORTED=["1.0.0","1.1.0","1.2.0"]
# Splits typed "other" answers to a multi question. No comma, because an answer may contain one.
OTHER_SEPARATORS=[";","\n"]
S=[("you","You","The basics people call you by."),
("look","Your look","How your Gem looks. Cosmetic only: kept apart from facts."),
("culture","Culture & heritage","What you want celebrated in your rooms and calendar."),
("home","Home & companions","The places, things and companions in your world."),
("life","Priorities & aspirations","What matters most right now."),
("health","Health & care","What you want to track, on your terms. No scores."),
("privacy","Privacy & display","Who sees what, and what AI may read."),
("preferences","Preferences","How you like to plan, eat, spend time and receive help."),
("constraints","Constraints","Limits a plan must respect.")]
def o(*a): return [{"value":x.lower().replace(" ","-").replace("/","-").replace("'","").replace("&","and").replace(",","").replace("(","").replace(")",""),"label":x} for x in a]
Q=[]
def q(id,sec,typ,prompt,help="",opts=None,why="",privacy="private",maxn=None,other=False,swatches=None):
    d={"id":id,"section":sec,"field":f"{sec}.{id}","type":typ,"prompt":prompt,"help":help,"why":why,"privacy":privacy}
    if opts: d["options"]=o(*opts)
    if swatches:
        for x,s in zip(d["options"],swatches): x["swatch"]=s
    if maxn: d["max"]=maxn
    if other: d["other"]=True
    Q.append(d)
q("preferred_name","you","text","What should Gem Life call you?","A first name, nickname or title.",why="Shown in greetings.",privacy="shown")
q("pronouns","you","single","Which pronouns should the app use?",opts=["she/her","he/him","they/them"],other=True,why="Used in any sentence the app writes about you.",privacy="shown")
q("birthday","you","date","When is your birthday?","Optional. Only used for your own celebration scene.",why="Birthday scene and reminders.")
q("hometown","you","text","Where are you from, or where is home to you?","A city, region or country.",why="Room details and seasonal moments.")
q("skin_depth","look","single","Which skin depth should your Gem match?","Pick the closest. You can change it any time.",opts=["Light","Light-medium","Medium","Medium-deep","Deep","Deepest"],swatches=["#e8c1a0","#c99a74","#a8754e","#7f5233","#5a3820","#3b2314"],why="Sets the avatar renders and the lighting so your skin looks rich, never ashy.",privacy="shown")
q("undertone","look","single","Which undertone fits your skin?",opts=["Warm golden","Warm red","Neutral","Cool","Olive","Not sure"],why="Lighting and outfit colours are chosen to flatter it.",privacy="shown")
q("hair_texture","look","multi","Which hair textures are you?","Pick any that apply.",opts=["2A–2C wavy","3A–3C curly","4A coily","4B coily","4C coily","Relaxed or pressed","Low cut or bald"],why="So hairstyles fall and shine like real hair.",privacy="shown")
q("hair_styles","look","multi","Which styles do you wear, or want as options?",opts=["Locs","Microlocs","Sisterlocks","Loc bob","Curly locs","Low bun","Bang sweep","Box braids","Knotless braids","Cornrows","Twists","Bantu knots","Afro","TWA","Puff","Silk press","Wig","Sew-in","Low cut"],other=True,why="Each becomes a choice in Create My Gem.",privacy="shown")
q("hair_accessories","look","multi","Which hair accessories should be available?",opts=["Loc cuffs","Beads","Scarf","Headwrap","Clips and pins","Bonnet","Durag"],other=True,why="Accessory picker in Create My Gem.",privacy="shown")
q("night_hair","look","single","What does your Gem wear to bed?",opts=["Satin bonnet","Silk scarf","Durag","Nothing"],why="Used in the night scenes.",privacy="shown")
q("body_shape","look","single","Which body shape should your Gem have?","Optional.",opts=["Petite","Slim","Athletic","Curvy","Plus","Tall","Prefer not to say"],why="Real body shapes, rendered with care.",privacy="shown")
q("style_vibe","look","multi","How would you describe your style?",opts=["Cosy","Sporty","Polished","Boho","Streetwear","African prints","Minimalist","Glam"],maxn=3,why="Outfits in each room follow it.",privacy="shown")
q("jewellery","look","multi","Which jewellery feels like you?",opts=["Gold hoops","Studs","Nose ring","Layered necklaces","Rings","Bracelets","Watch"],other=True,why="Accessory picker.",privacy="shown")
q("roots","culture","multi","Where are your roots?","Pick any. You can add your own.",opts=["Black American","Caribbean","African","Afro-Latina","Black British","Mixed heritage"],other=True,why="Patterns, food, music and holidays in your rooms.")
q("places","culture","text","Any places that matter to you?","A state, island, country, neighbourhood or family home.",why="Art and photos in your rooms.")
q("celebrations","culture","multi","Which days should the Console celebrate?",opts=["Juneteenth","Black History Month","Kwanzaa","Christmas","Easter","Eid","Carnival","Emancipation Day","HBCU homecoming","Family reunion"],other=True,why="Warm scene changes on those days.",privacy="shown")
q("community","culture","text","Communities you belong to?","An HBCU, sorority or fraternity, church, or local group. Optional.",why="Colours and keepsakes in your rooms.")
q("faith","culture","single","Should faith show up in the app?",opts=["Yes, Christian","Yes, Muslim","Yes, another faith","Spiritual, not religious","No"],why="Only shown if you say yes.")
q("artists","culture","text","Artists whose style you love?","Their style can inspire the art on your walls.",why="Wall art direction (style only, never copies).")
q("authors","culture","text","Authors or books for your shelf?",why="Your Knowledge bookshelf.")
q("music","culture","multi","Which music fills your home?",opts=["R&B","Neo-soul","Hip-hop","Gospel","Jazz","Blues","Afrobeats","Amapiano","Reggae and dancehall","House"],other=True,why="The speaker in My Space opens it.",privacy="shown")
q("patterns","culture","multi","Which patterns would you like as accents?","Used respectfully, as accents.",opts=["Kente","Mudcloth","Ankara wax print","Adinkra symbols","None"],why="Pillows, throws and rugs.",privacy="shown")
q("foods","culture","text","Dishes that feel like home?",why="Kitchen details and holiday scenes.")
q("rooms","home","multi","Which rooms should your world have?",opts=["Living room","Office","Kitchen","Bedroom","Home gym","Library corner","Garden","Garage"],why="Each becomes a scene.",privacy="shown")
q("companions","home","text","Who lives with you?","Pets with name, species and breed. For example: Pepper, dog, dachshund.",why="Companions and their care records.",privacy="shown")
q("vehicle","home","text","Your vehicle, if you have one?","Type and colour is enough, e.g. blue SUV.",why="The car outside your window.",privacy="shown")
q("objects","home","text","Objects that mean something to you?","A record player, a plant, a family photo.",why="They become buttons in your rooms.",privacy="shown")
q("priorities","life","multi","What matters most right now?","Pick up to three.",opts=["Health","Money","Career","Family","Faith","Learning","Creativity","Rest","Community","Home"],maxn=3,why="Orders what My Space shows first.")
q("aspirations","life","long","What are you working toward?","A few lines. This is yours alone.",why="Goals and the vision wall.")
q("focus","life","text","What is your focus this month?",why="Today panel.",privacy="shown")
q("track","health","multi","What do you want to track?",opts=["Workouts","Sleep","Water","Nutrition","Medications","Appointments","Cycle","Mood","Hair care","Skincare"],why="Only these appear in Health.")
q("wash_day","health","single","How often is wash day?",opts=["Weekly","Every two weeks","Monthly","With each style","Not for me"],why="A gentle reminder, if you want one.")
q("skin_care","health","multi","Any skincare focus?",opts=["Even tone","Dryness","Sun protection","Breakouts","Nothing specific"],why="Your routine checklist.")
q("sources","health","multi","Where should health numbers come from?",opts=["I log them myself","Apple Health export","Strava","Hevy","MyFitnessPal"],why="Every number shows its source.")
q("on_screen","privacy","multi","Which sections may appear on screen?","Anything not picked stays in your profile only.",opts=["You","Your look","Culture & heritage","Home & companions","Priorities & aspirations","Health & care"],why="Controls what the Console displays.")
q("ai_access","privacy","single","May AI features read your profile?","The app works fully without AI either way.",opts=["Yes, all of it","Only what is on screen","No"],why="AI can assist but is never required.")
q("schedule","preferences","multi","When do you like to plan, work and rest?","One preference per line.",other=True)
q("food","preferences","multi","What foods do you enjoy or choose to avoid?","One preference per line.",other=True)
q("activities","preferences","multi","How do you like to move, learn and relax?","One preference per line.",other=True)
q("support","preferences","multi","How do you like to be helped?","One preference per line.",other=True)
q("other","preferences","multi","Any other preferences?","One preference per line.",other=True)
q("time","constraints","multi","What time limits must a plan respect?","One limit per line.",other=True)
q("money","constraints","multi","What spending limits must a plan respect?","One limit per line.",other=True)
q("food","constraints","multi","What foods must a plan exclude?","One limit per line.",other=True)
q("health","constraints","multi","What health limits must a plan respect?","One limit per line.",other=True)
q("other","constraints","multi","Any other limits?","One limit per line.",other=True)
cat={"version":VERSION,"updated":"2026-12-22","other_separators":OTHER_SEPARATORS,"sections":[{"id":a,"title":b,"intro":c} for a,b,c in S],"questions":Q}
json.dump(cat,open("questions.json","w"),indent=1,ensure_ascii=False)
props={}
for a,b,c in S:
    props[a]={"type":"object","title":b,"description":c,"additionalProperties":False,"properties":{}}
for x in Q:
    p={"title":x["prompt"],"description":(x["why"]+f" Privacy: {x['privacy']}.").strip()}
    vals=[v["value"] for v in x.get("options",[])]
    if x["type"]=="single":
        p.update({"type":"string"}); 
        if not x.get("other"): p["enum"]=vals
        else: p["examples"]=vals
    elif x["type"]=="multi":
        it={"type":"string"}
        if vals and not x.get("other"): it["enum"]=vals
        p.update({"type":"array","items":it,"uniqueItems":True})
        if x.get("max"): p["maxItems"]=x["max"]
    elif x["type"]=="date": p.update({"type":"string","format":"date"})
    else: p.update({"type":"string","maxLength":2000 if x["type"]=="long" else 300})
    props[x["section"]]["properties"][x["id"]]=p
schema={"$schema":"https://json-schema.org/draft/2020-12/schema","$id":"https://gemsforge.com/schemas/gem-life/profile/profile.schema.json","title":"Gem Life profile","description":"Your profile for Gem Life. 'look' is cosmetic avatar data, kept apart from facts. Every field is optional.","type":"object","required":["schema_version"],"additionalProperties":False,
"properties":{"schema_version":{"enum":SUPPORTED},"updated_at":{"type":"string","format":"date-time"},**props}}
json.dump(schema,open("profile.schema.json","w"),indent=1,ensure_ascii=False)
print(len(Q))
