#!/usr/bin/env python3
"""Two tokens of one's own and a pool of them, made with nothing but the wallet's buttons in headless Chrome, and then swaps in both directions by
two people. What each swap brings is worked out here a second time from what lay in the pool before (0.3 % stays, rounded in the pool's favour) and
compared with the balances on the chain; no token may appear or vanish, and the pool may never be worth less. Also what the form refuses.
usage: bash tests/web_net.sh make_token_ui.py     or, with that network running: API=… DIR=… NODE=… B=… python3 tests/make_token_ui.py
[SHOTS=<folder>] writes pictures, [VIDEO=<folder>] films the first wallet. needs python playwright, google-chrome."""
import json,os,struct,subprocess,urllib.request
from playwright.sync_api import sync_playwright
A=os.environ.get("API","http://127.0.0.1:8590"); S=os.environ.get("SHOTS"); V=os.environ.get("VIDEO"); D=os.environ["DIR"]; B=os.environ["B"]; NODE=os.environ.get("NODE","127.0.0.1:9590")
def api(p,body=None): return json.load(urllib.request.urlopen(urllib.request.Request(A+"/api/"+p,data=body and json.dumps(body).encode())))
def view(c,m,i=""):
    r=api("view",{"contract":c,"method":m,"input":i}); assert r["ok"],r; return bytes.fromhex(r["return"])
num=lambda b: int.from_bytes(b,"little"); bal=lambda t,a: num(view(t,"balance_of",a)); inpool=lambda p: [num(view(p,"pool")[64+8*i:72+8*i]) for i in range(3)]
up=lambda a,b: -(-a//b)
def brings(have,g,n): net=n-up(n*3,1000); return net*have[1-g]//(have[g]+net)
DOT="addEventListener('DOMContentLoaded',()=>{const d=document.createElement('div');d.style.cssText='position:fixed;z-index:99;width:20px;height:20px;border-radius:50%;background:#f3a71299;border:2px solid #0a3238;pointer-events:none;left:-40px;top:0;translate:-50% -50%';document.documentElement.append(d);addEventListener('pointermove',e=>{d.style.left=e.clientX+'px';d.style.top=e.clientY+'px'},true)})"
with sync_playwright() as pw:
    br=pw.chromium.launch(executable_path="/usr/bin/google-chrome",args=["--no-sandbox"]); errs=[]
    def person(name,film=None):
        c=br.new_context(viewport={"width":1280,"height":800},**({"record_video_dir":film,"record_video_size":{"width":1280,"height":800}} if film else {})); p=c.new_page(); p.film=film
        if film: p.add_init_script(DOT)
        p.on("pageerror",lambda e: errs.append(name+" JS "+str(e))); p.on("console",lambda m: errs.append(name+": "+m.text) if m.type=="error" and "Failed to load resource" not in m.text else None)
        p.goto(A+"/wallet"); p.click("#b-new"); p.check("#saved"); p.fill("#pw1","correct horse"); p.fill("#pw2","correct horse"); p.click("#b-create"); p.wait_for_selector("#v-main:not(.hide)",timeout=60000)
        me=p.evaluate("keys.address"); r=subprocess.run([B,"send","--dir",D,"--node",NODE,"--from","alice","--to",me,"--amount","500"],capture_output=True,text=True); assert r.returncode==0,r.stderr
        until(p,"document.getElementById('bal').textContent==='500'"); return p,me
    def until(p,js,secs=40):
        for _ in range(secs*10):
            if p.evaluate(js): return
            p.wait_for_timeout(100)
        raise SystemExit("timeout: "+js+" | "+p.inner_text("#m-act")+" | "+p.inner_text("#m-tmake"))
    see=lambda p,ms=900: p.film and p.wait_for_timeout(ms)
    def click(p,sel):
        b=p.locator(sel).first
        if p.film: b.scroll_into_view_if_needed(); p.wait_for_timeout(250); r=b.bounding_box(); p.mouse.move(r["x"]+r["width"]/2,r["y"]+r["height"]/2,steps=14); p.wait_for_timeout(150)
        b.click()
    def put(p,sel,text):
        if p.film: click(p,sel); p.fill(sel,""); p.keyboard.type(text,delay=70)
        else: p.fill(sel,text)
    shot=lambda p,n: S and p.screenshot(path=f"{S}/m-{n}.png",full_page=True)
    def go(p,sel,*need,steps=1):
        "press, read what is to be signed, sign, wait until all of it is final"
        p.evaluate("say('m-act','')"); click(p,sel)
        for i in range(steps):
            p.wait_for_selector("#cf[open]",timeout=30000); t=p.inner_text("#cf")
            for x in need if i==steps-1 else []: assert x in t,(x,t)
            see(p,1500); click(p,"#cf-yes"); p.wait_for_selector("#cf:not([open])",state="attached")
        until(p,"!document.getElementById('cf').open&&/ (ok|bad)$/.test(document.getElementById('m-act').className.trim())&&!/last step/.test(document.getElementById('m-act').textContent)"); see(p,1600); m=p.inner_text("#m-act"); assert "bad" not in p.get_attribute("#m-act","class"),m; return m
    a,PA=person("ann",V); b,PB=person("ben"); print("two new wallets with 500 coins each")

    # what the form refuses, before anything is signed
    b.click("#tok-make summary"); n0=api("account/"+PB)["nonce"]
    for sym,name,many,parts,why in (("","Gold","5","2","A symbol has"),("GO LD","Gold","5","2","A symbol has"),("GOLD","","5","2","A name has"),("GOLD","é"*17,"5","2","A name has"),("GOLD","Gold","","2","Say how many"),("GOLD","Gold","0","2","Say how many"),("GOLD","Gold","1.005","2","at most 2 digits"),("GOLD","Gold","1.5","0","whole number"),("GOLD","Gold","184467440737095516.16","2","too many")):
        b.fill("#t-symbol",sym); b.fill("#t-name",name); b.fill("#t-many",many); b.select_option("#t-parts",parts); b.click("#b-t-make"); until(b,"document.getElementById('m-tmake').className.includes('bad')"); assert why in b.inner_text("#m-tmake"),(sym,name,many,b.inner_text("#m-tmake"))
    assert api("account/"+PB)["nonce"]==n0 and not b.locator("#cf[open]").count(); b.click("#tok-make summary")

    # two tokens
    def token(p,me,sym,name,many,units,parts="2",more=False):
        if not p.evaluate("document.getElementById('tok-make').open"): click(p,"#tok-make summary")
        put(p,"#t-symbol",sym.lower()); put(p,"#t-name",name); put(p,"#t-many",many); p.select_option("#t-parts",parts); p.set_checked("#t-more",more); shot(p,"form")
        m=go(p,"#b-t-make",sym,name,"never, not even by you" if not more else "as many as you like"); assert sym+" is there" in m,m
        t=p.evaluate("tokens.find(t=>t.symbol===%s).address"%json.dumps(sym)); con=api("contract/"+t); assert con["admin"] is None and con["known"]["name"]=="standard_token",con
        assert view(t,"symbol").decode()==sym and view(t,"name").decode()==name and view(t,"decimals")==bytes([int(parts)]) and num(view(t,"total_supply"))==units==bal(t,me) and view(t,"owner")==(bytes.fromhex(me) if more else b""); assert sym in p.inner_text("#tok-list"); return t
    G=token(a,PA,"GOLD","Gold points","1000000",100_000_000); R=token(a,PA,"SILV","Silver points","5000000",500_000_000); print("two tokens: 1,000,000 GOLD and 5,000,000 SILV"); shot(a,"tokens")

    # a pool of the two
    click(a,"#tab-swap"); click(a,"#w-make summary"); until(a,"document.getElementById('w-kb').options.length===3"); a.select_option("#w-ka",G); a.select_option("#w-kb",R); see(a); go(a,"#b-w-make","GOLD","SILV"); until(a,"!!poolData"); P=a.evaluate("pool"); assert api("contract/"+P)["admin"] is None
    put(a,"#w-a","100000"); put(a,"#w-b","500000"); go(a,"#b-w-add","100,000 GOLD","500,000 SILV",steps=3); assert inpool(P)[:2]==[10_000_000,50_000_000]; until(a,"document.getElementById('w-head').textContent.includes('1 GOLD is about 5 SILV')"); see(a,1500); print("a pool of 100,000 GOLD and 500,000 SILV"); shot(a,"pool")

    def total(): return all(sum(bal(t,x) for x in (PA,PB,P))==n for t,n in ((G,100_000_000),(R,500_000_000)))
    def swap(p,me,g,text,n):
        give,get=(G,R)[g],(G,R)[1-g]; h=inpool(P); w0=(bal(give,me),bal(get,me)); want=brings(h,g,n)
        if p.evaluate("give")!=g: click(p,"#b-w-turn")
        put(p,"#w-amt",text); until(p,"document.getElementById('w-out').textContent!=='0'"); shown=p.inner_text("#w-out"); assert round(float(shown.replace(",",""))*100)==want,(shown,want); see(p,1300); shot(p,"swap")
        m=go(p,"#b-w-swap",steps=2); w1=(bal(give,me),bal(get,me)); h1=inpool(P)
        assert w0[0]-w1[0]==n and w1[1]-w0[1]==want,(w0,w1,n,want); assert h1[g]-h[g]==n and h[1-g]-h1[1-g]==want and h1[0]*h1[1]>=h[0]*h[1] and h1[2]==h[2] and total(); print(f"  gave {n/100:,.2f} {('GOLD','SILV')[g]}, got {want/100:,.2f} {('GOLD','SILV')[1-g]}: as worked out; {m}"); return want
    print("swaps:"); got=swap(a,PA,0,"1000",100_000); swap(a,PA,1,"2500.50",250_050)
    # there and back at once: nobody can gain by it
    before=(bal(G,PA),bal(R,PA)); x=swap(a,PA,0,"50",5_000); y=swap(a,PA,1,f"{x/100:.2f}",x); assert y<5_000 and bal(R,PA)==before[1] and before[0]-bal(G,PA)==5_000-y; print(f"  50 GOLD there and back: {y/100} came back, the rest is the pool's 0.3% twice")

    # a second person: gets some GOLD, adds the pool by its address, swaps
    click(a,"#tab-send"); click(a,f"#s-what [data-what='{G}']"); put(a,"#s-to",PB); put(a,"#s-amt","5000"); until(a,"document.getElementById('s-who').textContent.includes('in use')"); go(a,"#b-send","5,000 GOLD"); assert bal(G,PB)==500_000
    b.click("#tab-swap"); b.click("#w-add summary"); b.fill("#w-in",P); b.click("#b-w-add2"); until(b,"!!poolData&&poolData.sides[0].have===500000n"); swap(b,PB,0,"5000",500_000); assert bal(G,PB)==0
    b.click("#b-w-turn"); b.fill("#w-amt","9999999"); until(b,"document.getElementById('w-why').textContent.includes('You have only')"); assert total()
    # one that can be added to; its maker makes more, and nobody else
    b.click("#tab-send"); M=token(b,PB,"POINT","Shop points","10",10,parts="0",more=True)
    click(a,"#tab-swap"); until(a,f"document.getElementById('w-head').textContent.includes('GOLD')"); see(a,2500)
    a.goto(A+"/#/tokens"); until(a,"document.getElementById('page').textContent.includes('GOLD')&&document.getElementById('page').textContent.includes('SILV')"); shot(a,"explorer"); see(a,3000); a.goto(A+"/#/address/"+P); until(a,"document.getElementById('main').textContent.includes('GOLD')"); see(a,3500); a.context.close()
    assert not errs,errs
print("TOKENS AND SWAPS: ALL PASS")
