#!/usr/bin/env python3
"""The explorer in headless Chrome: every page at three widths and in both themes without errors or sideways scrolling, the row
of blocks on the first page moving by itself, a block under the pointer, walking along the chain with the arrow keys, following
links and going back, the search (also while a slow page is still coming), wrong addresses, a long list, the pages
of transactions (none twice, none left out), their filters, what waits and what arrives while one looks, the table for a spreadsheet, the tabs of an address, what the search proposes, the two
small pictures of the last blocks, and text from a contract that tries to be HTML. Checked
against the node's API.
usage: API=http://127.0.0.1:8080 [SHOTS=<folder>] python3 tests/explorer_ui.py
needs a running node with --role rpc whose chain has payments, a contract call and a block with more than 60 transactions
among its first 60 blocks; DIR (its folder, with keys for bob and carol), NODE and B (the binary) to send some; python playwright, google-chrome."""
import csv,json,os,subprocess,urllib.error,urllib.request
from playwright.sync_api import sync_playwright
A=os.environ.get("API","http://127.0.0.1:8080"); S=os.environ.get("SHOTS"); api=lambda p: json.load(urllib.request.urlopen(A+"/api/"+p))
C=api("status")["coin"]
kinds={}; big=None; hostile=[]
for h in range(1,min(60,api("status")["height"])+1):
    b=api(f"block/{h}"); big=h if b["txs"]>60 else big
    for t in b["transactions"]:
        if t["kind"]["type"]=="transfer" and t["kind"]["amount"]<100*C and "transfer" in kinds: continue
        kinds[t["kind"]["type"]]=t
        if "<" in str(t["kind"].get("method","")): hostile.append(t)
assert big and {"transfer","call","deploy"}<=set(kinds),(big,list(kinds))
pay,call=kinds["transfer"],kinds["call"]
PAGES={"home":"/","blocks":"/#/blocks","txs":"/#/txs","validators":"/#/validators","block":f"/#/block/{big}","payment":"/#/tx/"+pay["id"],"call":"/#/tx/"+call["id"],"contract":"/#/address/"+call["kind"]["to"],"address":"/#/address/"+pay["from"],"validator":"/#/address/"+api("validators")["validators"][0]["address"],"faucet":"/#/faucet","contracts":"/#/txs?kind=contract","tokens":"/#/tokens","accounts":"/#/accounts","code":"/#/address/"+call["kind"]["to"]+"?tab=contract"}
with sync_playwright() as pw:
    br=pw.chromium.launch(executable_path="/usr/bin/google-chrome",args=["--no-sandbox"]); errs=[]
    def page(w,h,dark=False):
        p=br.new_context(viewport={"width":w,"height":h},color_scheme="dark" if dark else "light").new_page()
        p.on("console",lambda m: errs.append(m.text) if m.type=="error" and "Failed to load resource" not in m.text else None); p.on("pageerror",lambda e: errs.append("JS "+str(e))); return p
    def until(p,js,secs=12):
        for _ in range(secs*10):
            if p.evaluate(js): return
            p.wait_for_timeout(100)
        raise SystemExit("timeout: "+js)
    for tag,w,h,dark in (("wide",1440,900,False),("dark",1440,900,True),("tablet",820,1100,False),("phone",390,844,False)):
        p=page(w,h,dark)
        for n,u in PAGES.items():
            p.goto(A+"/#/faucet"); p.goto(A+u); p.wait_for_timeout(900)
            assert p.evaluate("document.documentElement.scrollWidth<=innerWidth"),f"{n} at {w} px scrolls sideways"
            assert "Not found" not in p.inner_text("#stage"),n
            if S: p.screenshot(path=f"{S}/x-{n}-{tag}.png")
        print(tag,"ok")
    p=page(1440,900); p.goto(A+"/"); p.wait_for_timeout(900)
    # the row of blocks: moves on by itself, tells about a block, opens it
    top=p.evaluate("tip.height"); until(p,f"tip.height>{top} && document.querySelector('.scene a[data-i=\"0\"]')?.getAttribute('href')==='#/block/'+tip.height",40)
    until(p,"document.querySelectorAll('.scene .next .edge').length===5"); p.wait_for_timeout(1500)
    spot=p.evaluate("(()=>{const a=document.querySelector('.scene a[data-i=\"2\"]'),r=a.getBoundingClientRect();return [r.x+r.width*.6,r.y+r.height*.55]})()"); p.mouse.move(*spot); p.wait_for_timeout(150)
    n=int(p.inner_text("#card b").split()[1].replace(",","")); b=api(f"block/{n}"); assert ("No transactions" if not b["txs"] else f"{b['txs']:,} transaction") in p.inner_text("#card"),p.inner_text("#card")
    p.mouse.click(*spot); until(p,"location.hash.startsWith('#/block/')"); p.mouse.move(5,5)
    # the arrow keys, and the ends of the chain
    p.goto(A+f"/#/block/{big}"); p.wait_for_timeout(700); p.keyboard.press("ArrowRight"); until(p,f"document.querySelector('#stage h1')?.textContent==='Block '+({big}-1).toLocaleString('en-US')"); p.keyboard.press("ArrowLeft"); until(p,f"document.querySelector('#stage h1')?.textContent==='Block '+({big}).toLocaleString('en-US')")
    p.goto(A+"/#/block/0"); p.wait_for_timeout(600); p.keyboard.press("ArrowRight"); p.wait_for_timeout(400); assert p.url.endswith("/block/0")
    # a long list shows its beginning first
    p.goto(A+f"/#/block/{big}"); p.wait_for_timeout(600); assert p.locator("#page tbody tr").count()==50; p.click("#all"); assert p.locator("#page tbody tr").count()==api(f"block/{big}")["txs"]
    # a payment says what the node says; its stone leads to the address, and back
    p.goto(A+"/#/tx/"+pay["id"]); p.wait_for_timeout(700); assert p.inner_text(".flow .mid b")==f"{pay['kind']['amount']//C:,}" and p.locator(".steps .y").count()==3
    p.click(".flow .end:last-child a"); until(p,"location.hash.startsWith('#/address/') && !!document.querySelector('#stage .worth')"); a=pay["kind"]["to"]; x=api("account/"+a); assert p.url.endswith(a)
    want=x["balance"]+x["stake"]+sum(d["amount"] for d in x["delegations"])+sum(u["amount"] for u in x["unbonding"]); got=float(p.inner_text(".worth").split()[0].replace(",",""))*C; assert abs(got-want)<=5000*C,(got,want)
    p.go_back(); until(p,"document.querySelector('#stage h1')?.textContent==='Payment'")
    # the public key: the address is its fingerprint, the page shows and copies all of it, and says so where there is none
    import hashlib
    def status(path):
        try: return urllib.request.urlopen(A+"/api/"+path).status
        except urllib.error.HTTPError as e: return e.code
    f=pay["from"]; k=api(f"account/{f}/public-key"); K=k["public_key"]; assert k["scheme"]=="ML-DSA-65" and len(K)==3904 and hashlib.sha3_256(b"\1"+bytes.fromhex(K)).hexdigest()==f
    p.context.grant_permissions(["clipboard-read","clipboard-write"]); p.goto(A+"/#/address/"+f); until(p,"!!document.querySelector('.pk')"); assert not p.locator(".pk>.mono").is_visible() and K[:32] in p.inner_text(".pk summary")
    p.click(".pk summary"); assert p.inner_text(".pk>.mono")==K; p.click(".pk ~ .copy"); until(p,"[...document.querySelectorAll('.pk ~ .copy')].some(b=>b.textContent==='Copied')"); assert p.evaluate("navigator.clipboard.readText()")==K
    if S: p.locator(".pk").scroll_into_view_if_needed(); p.screenshot(path=f"{S}/x-key.png")
    first=next(t for t in api(f"account/{f}/txs")[::-1] if t["from"]==f) if api("account/"+f)["nonce"]<100 else next(t for h in range(1,60) for t in api(f"block/{h}")["transactions"] if t["from"]==f and t["nonce"]==0)
    assert api("tx/"+first["id"])["carries_pubkey"]; p.goto(A+"/#/tx/"+first["id"]); until(p,"document.getElementById('page').innerText.includes('first transaction, so') && !!document.querySelector('.pk')"); assert K[:32] in p.inner_text(".pk summary")
    if S: p.wait_for_timeout(900); p.locator(".pk").scroll_into_view_if_needed(); p.screenshot(path=f"{S}/x-key-tx.png")
    m=page(390,844); m.goto(A+"/#/address/"+f); until(m,"!!document.querySelector('.pk')"); m.click(".pk summary"); assert m.inner_text(".pk>.mono")==K and m.evaluate("document.documentElement.scrollWidth<=innerWidth"); m.context.close()
    nobody="12"*32; assert status(f"account/{nobody}/public-key")==404 and status("account/12/public-key")==400 and status(f"account/{call['kind']['to']}/public-key")==404
    p.goto(A+"/#/address/"+nobody); until(p,"document.body.innerText.includes('Not known yet')"); assert p.locator(".pk").count()==0
    p.goto(A+"/#/address/"+call["kind"]["to"]+"?tab=contract"); until(p,"document.body.innerText.includes('None. Only the contract')"); assert p.locator(".pk").count()==0; print("public key ok")
    p.goto(A+"/#/tx/"+pay["id"]); until(p,"document.querySelector('#stage h1')?.textContent==='Payment'")
    # search
    p.keyboard.press("/"); p.keyboard.type(str(big)); p.keyboard.press("Enter"); until(p,f"location.hash==='#/block/{big}'"); p.fill("#q",a); p.keyboard.press("Enter"); until(p,f"location.hash==='#/address/{a}'")
    p.fill("#q","<img src=x onerror=BAD=1>"); p.keyboard.press("Enter"); until(p,"!!document.getElementById('none')"); assert "<img" in p.inner_text("#none")
    # a page that comes late does not wipe what was typed meanwhile, nor its answer; a new block does not either
    SLOW="(()=>{const f=window.fetch;window.fetch=(u,...x)=>String(u).includes('/account/')?new Promise(r=>setTimeout(r,1500)).then(()=>f(u,...x)):f(u,...x)})()"
    p.goto(A+"/"); p.wait_for_timeout(900); p.evaluate(SLOW); p.fill("#q",a); p.keyboard.press("Enter"); until(p,f"location.hash==='#/address/{a}'"); p.fill("#q","nothing here"); p.wait_for_timeout(2600)
    assert p.evaluate("!!document.querySelector('#stage .worth')") and p.input_value("#q")=="nothing here","the late page wiped the search"
    p.goto(A+"/"); p.wait_for_timeout(900); p.evaluate(SLOW); p.fill("#q",a); p.keyboard.press("Enter"); until(p,f"location.hash==='#/address/{a}'"); p.fill("#q","nothing here"); p.keyboard.press("Enter"); p.wait_for_timeout(2600)
    assert p.evaluate("!!document.querySelector('#stage .worth')") and "nothing here" in p.inner_text("#none"),"the late page wiped the answer"
    p.goto(A+"/"); p.wait_for_timeout(900); assert p.locator("#none").count()==0 and p.input_value("#q")==""
    p.fill("#q","nothing here"); p.keyboard.press("Enter"); until(p,"!!document.getElementById('none')"); h=api("status")["height"]; until(p,f"!document.getElementById('tip').textContent.includes('{h:,}')"); p.wait_for_timeout(300); assert p.locator("#none").count()==1,"a new block wiped the answer"
    p.fill("#q",str(big)); p.keyboard.press("Enter"); until(p,f"location.hash==='#/block/{big}'"); until(p,"!document.getElementById('none')")
    for u in ("/#/address/zz","/#/block/999999999","/#/tx/12"): p.goto(A+u); until(p,"document.querySelector('#stage h1')?.textContent==='Not found'")
    p.goto(A+"/#/constructor"); until(p,"document.querySelector('#stage h1')?.textContent?.includes('no such page')")
    # text from contracts stays text
    for t in hostile:
        for u in ("/#/tx/"+t["id"],"/#/address/"+t["kind"]["to"],"/#/block/%d"%api("tx/"+t["id"])["height"]):
            p.goto(A+u); p.wait_for_timeout(600); assert p.evaluate("window.BAD===undefined && !document.querySelector('main img, main svg[onload]')"),u
        assert "<img" in p.inner_text("main"),"the hostile name is not shown"
    print("text from contracts:",f"{len(hostile)} hostile calls shown as text" if hostile else "NOT TESTED, no such call on this chain")
    # pages of transactions: walked from the newest to the oldest, they are what the node has
    def every(path):
        out,at=[],""
        while True:
            r=api(f"{path}{'&' if '?' in path else '?'}limit=100{at}"); out+=r["transactions"]
            if not r["next"]: return out
            at="&before="+r["next"]
    ids="[...document.querySelectorAll('#page tr[data-k]')].map(r=>r.dataset.k)"
    def walk(p):
        out=[]
        while True:
            l=p.evaluate(ids); out+=l; older=p.locator(".pager a",has_text="Older")
            if not older.count() or older.get_attribute("href") is None: return out
            older.click(); until(p,f"{ids}[0]!=={json.dumps(l[0])} || document.querySelector('#page .empty')")
    full=every("transactions"); p.goto(A+"/#/txs"); until(p,ids+".length===25"); assert walk(p)==[t["id"] for t in full] and len(full)==api("status")["total_txs"]
    l=p.evaluate(ids); p.locator(".pager a",has_text="Newer").first.click(); until(p,f"{ids}[0]!=={json.dumps(l[0])}"); l=p.evaluate(ids); at=[t["id"] for t in full].index(l[0]); assert l==[t["id"] for t in full][at:at+25]
    p.click(".chips a:has-text('Contracts')"); until(p,"location.hash==='#/txs?kind=contract' && document.querySelector('.chips [aria-current]').textContent==='Contracts'"); p.wait_for_timeout(400)
    want=[t for t in full if t["kind"]["type"] in ("deploy","call","upgrade","set_admin")]; assert walk(p)==[t["id"] for t in want]
    refused=next(t for t in want if api("tx/"+t["id"])["receipt"]["ok"] is False); assert p.locator(f"tr[data-k='{refused['id']}'] .state.bad").count()==1 and p.locator(".state.bad").count()==sum(t.get("ok") is False for t in want)
    p.click(".chips a:has-text('Staking')"); until(p,"document.querySelector('#page .empty')?.textContent.includes('None of this kind among')")
    who=pay["from"]; mine=every(f"account/{who}/transactions"); assert {t["id"] for t in mine}=={t["id"] for t in full if who in (t["from"],t["kind"].get("to"))}
    p.goto(A+f"/#/address/{who}?way=out"); until(p,ids+".length>0"); assert walk(p)==[t["id"] for t in mine if t["from"]==who] and p.locator(".way.in").count()==0
    p.click("#when"); until(p,"document.querySelector('#when').textContent==='Time (UTC)'"); assert p.inner_text("#page tbody time").startswith("20"); p.click("#when"); until(p,"document.querySelector('#when').textContent==='When'"); print("pages of transactions ok:",len(full))
    # what waits stands first and is no longer there when a block has it
    row={k:pay[k] for k in ("from","kind","fee","nonce","sig_bytes")}|{"id":"ab"*32,"pending":True,"waited_ms":5}; there=[True]
    p.route("**/api/pending*",lambda r: r.fulfill(json={"total":int(there[0]),"transactions":[row] if there[0] else []}))
    p.goto(A+"/#/txs"); until(p,"document.querySelector('#page tr[data-k]')?.className==='waits' && !!document.querySelector('.waits .state.wait')"); assert "1 waiting for a block" in p.inner_text("#stage")
    if S: p.screenshot(path=f"{S}/x-waits.png")
    there[0]=False; until(p,"!document.querySelector('.waits')",20); p.unroute("**/api/pending*")
    B,D,N=(os.environ.get(k) for k in ("B","DIR","NODE"))
    if B and D and N:
        run=lambda *a: subprocess.run([B,a[0],"--dir",D,"--node",N,*a[1:]],capture_output=True,text=True)
        def send(n): r=run("send","--from","bob","--to","carol","--amount",str(n)); assert r.returncode==0,r.stdout+r.stderr; return api("transactions?limit=1")["transactions"][0]["id"]
        # a payment arrives by itself; not while the list is held; and then again
        new=send(11); until(p,f"{ids}.includes('{new}')"); p.click("#live"); until(p,"document.querySelector('#live').textContent.includes('Paused')"); new=send(12); p.wait_for_timeout(5000); assert new not in p.evaluate(ids)
        p.click("#live"); until(p,f"{ids}.includes('{new}')"); new=send(13); until(p,f"{ids}.includes('{new}')"); assert p.evaluate("document.activeElement.id")=="live"
        # the spreadsheet: all there is, and nothing in it that would be a formula
        run("call","--from","bob","--contract","evil","--method","=1+1,\"x\""); full=every("transactions"); assert full[0]["kind"]["method"]=='=1+1,"x"'
        p.goto(A+"/#/faucet"); p.goto(A+"/#/txs"); until(p,"!!document.getElementById('csv')")
        with p.expect_download() as d: p.click("#csv")
        rows=list(csv.reader(open(d.value.path(),newline="",encoding="utf-8"))); assert [r[0] for r in rows[1:]]==[t["id"] for t in full][:1000] and rows[1][3]=='Call of =1+1,"x"' and not any(c[:1] in "=+-@" for r in rows for c in r if c),rows[:3]
        i=next(i for i,t in enumerate(full) if t["id"]==pay["id"]); assert float(rows[i+1][6])==pay["kind"]["amount"]/C and rows[i+1][8]=="final" and [r[8] for r in rows if r[0]==refused["id"]]==["failed"]; print("live list and spreadsheet ok")
    else: print("live list and spreadsheet: NOT TESTED, no DIR, NODE and B")
    # tabs: the open one is in the address of the page, the others are not to be seen
    c=call["kind"]["to"]; p.goto(A+"/#/address/"+c); until(p,"document.querySelectorAll('[role=tab]').length>=2"); p.click("#tab-txs"); assert p.url.endswith("?tab=txs") and p.locator("[role=tabpanel]:visible").count()==1 and p.locator("#panel-txs").is_visible()
    p.keyboard.press("ArrowLeft"); assert p.evaluate("document.activeElement.getAttribute('aria-selected')")=="true" and not p.locator("#panel-txs").is_visible(); p.click("#tab-contract"); p.reload(); until(p,"document.querySelector('#tab-contract')?.getAttribute('aria-selected')==='true'"); assert p.locator("#panel-contract").is_visible()
    # the search proposes, the keys choose
    p.goto(A+"/"); until(p,"!!document.querySelector('.bars')"); p.click("#q"); p.keyboard.type("validator 2"); until(p,"document.querySelectorAll('#hints a').length===1"); p.keyboard.press("Escape"); assert not p.locator("#hints").is_visible()
    p.fill("#q",""); p.keyboard.type(who[:6]); until(p,f"document.querySelector('#hints a')?.getAttribute('href')==='#/address/{who}'")
    if S: p.screenshot(path=f"{S}/x-hints.png")
    p.keyboard.press("ArrowDown"); p.keyboard.press("Enter"); until(p,f"location.hash==='#/address/{who}'"); assert not p.locator("#hints").is_visible() and p.input_value("#q")==""
    p.fill("#q",""); p.click("#q"); p.keyboard.type(str(big)); until(p,"!!document.querySelector('#hints a')"); p.click("#hints a"); until(p,f"location.hash==='#/block/{big}'")
    if hostile: p.click("#q"); p.keyboard.type("<img"); until(p,"document.querySelector('#hints a')?.textContent.includes('<img')"); assert not p.locator("#hints img").count(); p.keyboard.press("Escape"); p.fill("#q","")
    # the pictures of the last blocks say what the blocks say
    p.goto(A+"/"); until(p,"!!document.querySelector('#chart-txs .bars a')"); b=p.locator("#chart-txs .bars a").nth(-4); n=int(b.get_attribute("href").split("/")[-1]); b.hover(); said=p.inner_text("#chart-txs .say")
    assert said==f"Block {n:,}: {api(f'block/{n}')['txs']:,} transaction"+("" if api(f"block/{n}")["txs"]==1 else "s"),said
    # one address, marked wherever it stands
    p.goto(A+"/#/block/%d"%api("tx/"+refused["id"])["height"]); p.goto(A+"/#/txs?kind=contract"); until(p,ids+".length>5"); p.locator(".who a[href^='#/address/']").first.hover(); assert p.evaluate("new Set([...document.querySelectorAll('.same')].map(a=>a.href)).size")==1; print("tabs, search and pictures ok")
    assert not errs,errs
print("EXPLORER UI: ALL PASS")
