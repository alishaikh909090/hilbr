#!/usr/bin/env python3
"""The app apps/launchpad as people use it: somebody launches a token with a picture, others buy and sell it, the maker collects the fees; every number the
page shows is worked out a second time here. Then what should not work: a token with other code on the list, links with mistakes, the first minute.
usage: QCHAIN_NEW_CHAIN_PROTOCOL=6 bash tests/web_net.sh launchpad_ui.py     (the contract asks for the time)
[SHOTS=<folder>] writes pictures. needs python playwright, pillow, google-chrome."""
import functools,http.server,io,json,os,struct,subprocess,threading,time,urllib.request
from PIL import Image,ImageDraw
from playwright.sync_api import sync_playwright
A=os.environ.get("API","http://127.0.0.1:8590"); S=os.environ.get("SHOTS"); D=os.environ["DIR"]; B=os.environ["B"]; NODE=os.environ.get("NODE","127.0.0.1:9590"); ROOT=os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
def api(p,body=None): return json.load(urllib.request.urlopen(urllib.request.Request(A+"/api/"+p,data=body and json.dumps(body).encode())))
def cli(*a):
    r=subprocess.run([B,a[0],"--dir",D,"--node",NODE,*a[1:]],capture_output=True,text=True); return r.stdout+r.stderr
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self,*a): pass
web=http.server.ThreadingHTTPServer(("127.0.0.1",0),functools.partial(Quiet,directory=ROOT+"/apps/launchpad")); threading.Thread(target=web.serve_forever,daemon=True).start()
C=ROOT+"/contracts/build/"; out=cli("deploy","--from","alice","--wasm",C+"launchpad.wasm","--name","pad"); assert "SUCCEEDED" in out,out
PAD=open(D+"/contracts/pad").read().strip(); APP=f"http://127.0.0.1:{web.server_port}/#node={A}&pad={PAD}"; u=lambda n: struct.pack("<Q",n).hex(); ALL=10**15; V=30000*10**6; COIN=api("status")["coin"]; assert COIN==10**6
def view(c,m,i=""): r=api("view",{"contract":c,"method":m,"input":i}); assert r["ok"],r; return bytes.fromhex(r["return"])
n8=lambda b,i: struct.unpack_from("<Q",b,i)[0]
def card(t): b=view(PAD,"card",t); assert b[:88]==view(t,"card"); return dict(maker=b[:32].hex(),coins=n8(b,32),owed=n8(b,40),earned=n8(b,48),trades=n8(b,56),volume=n8(b,64),born=n8(b,72),left=n8(b,80),pic=n8(b,88),rest=b[112:].decode())
bal=lambda a: api("account/"+a)["balance"]; has=lambda t,a: n8(view(t,"balance_of",a),0); spent=lambda a: sum(x["fee"] for x in api(f"account/{a}/transactions?way=out&limit=100")["transactions"])
def cup(c1,c2):
    i=Image.new("RGB",(900,700),c1); d=ImageDraw.Draw(i); d.ellipse((270,170,630,530),fill=c2); d.ellipse((320,220,580,480),fill="#fff3df"); d.ellipse((350,250,550,450),fill="#8a4b1c"); f=io.BytesIO(); i.save(f,"PNG"); return f.getvalue()
with sync_playwright() as pw:
    br=pw.chromium.launch(executable_path="/usr/bin/google-chrome",args=["--no-sandbox"]); errs=[]
    def until(p,js,secs=40):
        for _ in range(secs*10):
            if p.evaluate(js): return
            p.wait_for_timeout(100)
        raise SystemExit("timeout: "+js+" | "+p.evaluate("document.body.innerText")[:1200])
    def watch(p,name): p.on("pageerror",lambda e: errs.append(name+" JS "+str(e))); p.on("console",lambda m: errs.append(name+": "+m.text) if m.type=="error" and "Failed to load resource" not in m.text else None); return p
    shot=lambda p,n: S and (p.wait_for_timeout(300),p.screenshot(path=f"{S}/l-{n}.png"))
    text=lambda p,i: p.evaluate("i=>document.querySelector(i).textContent",i); said=lambda p,t: until(p,f"document.getElementById('say').textContent.includes({json.dumps(t)})")
    def person(name):
        c=br.new_context(viewport={"width":1240,"height":900}); p=watch(c.new_page(),name); p.goto(APP); until(p,"document.getElementById('net').textContent.includes('launched so far')"); return p
    def wallet(p,press,name):
        with p.expect_popup() as w: press()
        w=watch(w.value,name); w.click("#b-new"); w.check("#saved"); w.fill("#pw1","correct horse"); w.fill("#pw2","correct horse"); w.click("#b-create"); w.wait_for_selector("#v-main:not(.hide)",timeout=60000); me=w.evaluate("keys.address"); w.wait_for_timeout(1500)
        assert not w.locator("#cf[open]").count(); out=cli("send","--from","alice","--to",me,"--amount","5000"); until(w,"acct&&acct.balance>=5000e6"); return w,me
    asked=lambda w: (w.wait_for_selector("#cf[open]",timeout=30000),w.wait_for_timeout(100),w.inner_text("#cf"))[2]
    def sign(w,good=True): w.click("#cf-yes"); until(w,f"document.getElementById('m-act').className.includes('{'ok' if good else 'bad'}')"); return text(w,"#m-act")

    # ---- launching
    a=person("ann"); until(a,"document.getElementById('list').textContent.includes('would be the first')"); a.click("#b-new"); assert a.is_disabled("#b-launch")
    a.fill("#n-symbol","chai"); a.fill("#n-name","Karak Chai"); W="Strong tea for the whole street. <img src=x onerror=BAD=1>"; a.fill("#n-words","é"*141); assert a.is_disabled("#b-launch") and text(a,"#n-left")=="2 too many"; a.fill("#n-words",W); assert a.is_enabled("#b-launch")
    a.set_input_files("#n-pic",{"name":"x.png","mimeType":"image/png","buffer":b"no picture"}); until(a,"document.getElementById('n-size').textContent.includes('not a picture')"); a.set_input_files("#n-pic",{"name":"cup.png","mimeType":"image/png","buffer":cup("#f3a12f","#0a5a4c")}); until(a,"document.getElementById('n-size').textContent.includes('bytes on the chain')"); shot(a,"new")
    w,PA=wallet(a,lambda:a.click("#b-launch"),"ann's wallet"); a.click("#b-launch"); t=asked(w); assert "An app asks: launch CHAI?" in t and "Karak Chai" in t and "none of them" in t and "nobody can ever change" in t and "<img" in t,t; assert w.evaluate("document.querySelector('#cf img').naturalWidth")>40; assert w.evaluate("document.activeElement.value")=="no"; shot(w,"sign-launch")
    guess=float(text(a,"#n-cost").split()[0]); b0=bal(PA); t0=time.time(); sign(w); said(a,"CHAI is launched"); took=time.time()-t0; T=n8(view(PAD,"count"),0); assert T==1; T=view(PAD,"page",u(9)+u(6))[16:48].hex(); c=card(T); assert c["maker"]==PA and c["rest"]=="CHAIKarak Chai"+W and c["left"]==ALL and has(T,PA)==0
    cost=(b0-bal(PA))/COIN; assert abs(cost-guess)<1,(cost,guess); print(f"launched in {took:.1f} s, for {cost:.2f} coins with a picture of {c['pic']} bytes (the page said about {guess})"); con=api("contract/"+T); assert con["known"]["name"]=="launch" and not con["admin"]
    until(a,"document.querySelector('#o-coin img')&&document.querySelector('#o-coin img').naturalWidth>40"); assert a.evaluate("typeof BAD")=="undefined" and W in text(a,"#o-words")
    # ---- the first minute
    assert a.is_visible("#early") and "first minute" in text(a,"#early"); shot(a,"early"); a.fill("#amount","100"); q=text(a,"#sum"); assert "Above the price now" in q; age=time.time()-c["born"]
    if age<50: assert float(q.split("Above the price now")[1].split("%")[0].replace(",",""))>5,q
    a.wait_for_timeout(int(max(0,63-(time.time()-c["born"]))*1000)); assert not a.is_visible("#early")

    # ---- another one buys: the page's numbers, the wallet's and the chain's are the same
    b=person("ben"); until(b,"document.querySelectorAll('.row').length===1"); shot(b,"list1"); b.click(".row"); until(b,"document.getElementById('o-value').textContent==='30,000 coins'"); b.fill("#amount","1,000"); want=ALL*990_000_000//(V+990_000_000)
    s=text(b,"#sum"); assert f"{want/1e6:,.0f} CHAI" in s,s; w2,PB=wallet(b,lambda:b.click("#b-trade"),"ben's wallet"); b.click("#b-trade"); t=asked(w2); assert "An app asks: Buy?" in t and "1,000 coins" in t and "You get at least" in t and f"{want*98//100//10**6:,}" in t and "CHAI" in t,t; shot(w2,"sign-buy"); b0=bal(PB)
    sign(w2); said(b,"You bought"); assert has(T,PB)==want,(has(T,PB),want); c=card(T); assert (c["coins"],c["owed"],c["trades"],c["volume"])==(995*COIN,5*COIN,1,1000*COIN); assert b.input_value("#me")==PB; until(b,"document.getElementById('sum').textContent.includes('You have')")
    worth=(V+c["coins"])*ALL//c["left"]; until(b,f"document.getElementById('o-value').textContent==='{worth/1e6:,.0f} coins'"); assert "+" in text(b,"#o-change"); until(a,f"document.getElementById('o-value').textContent==='{worth/1e6:,.0f} coins'"); print(f"1,000 coins bought {want/1e6:,.0f} CHAI; all of it is worth {worth/1e6:,.0f} coins now, and the other page shows it by itself")
    # the maker buys too, then ben sells half of his
    a.fill("#amount","250.5"); a.click("#b-trade"); asked(w); sign(w); said(a,"You bought"); b.wait_for_timeout(2500)
    b.click("#side [data-side='1']"); b.click("#quick button:has-text('Half')"); half=want//2; c=card(T); al=(V+c["coins"])*half//(c["left"]+half); fee=-(-al//100); pay=al-fee; s=text(b,"#sum"); assert f"{pay/1e6:,.2f}".rstrip("0") in s,(s,pay); b.click("#b-trade"); t=asked(w2); assert "You give" in t and "You get at least" in t and "Coins you send along" in t,t; b0=bal(PB); f0=spent(PB); sign(w2); said(b,"Sold for"); d=api("status"); assert has(T,PB)==want-half
    c2=card(T); assert c2["coins"]==c["coins"]-pay-fee//2 and c2["owed"]==c["owed"]+fee//2; got=bal(PB)-b0+spent(PB)-f0; assert 0<=pay-got<=300000,(pay,got); shot(b,"one"); print(f"half of it sold for {pay/1e6:,.2f} coins (the rest is the deposit for the entry of the trade: {(pay-got)/1e6})")
    assert bal(T)==c2["coins"]+c2["owed"]; b.fill("#amount","999999999"); assert b.is_disabled("#b-trade") and "not have that many" in text(b,"#sum")
    # the token is a token everywhere: the wallet lists it, and can send it
    until(w2,"tokens.some(t=>t.symbol==='CHAI')"); w.evaluate("a=>{location.hash='#call-'+a+'-collect--0'}",T); t=asked(w); assert "maker" in t; o=c2["owed"]; b0=bal(PA); f0=spent(PA); sign(w); assert bal(PA)-b0+spent(PA)-f0==o; print(f"the maker collected {o/1e6} coins of fees")

    # ---- what should not work
    fake=open(C+"launch.wasm","rb").read(); os.makedirs(D+"/x",exist_ok=True); open(D+"/x/fake.wasm","wb").write(fake+b"\x00\x02\x01x"); title=b"CHAI Karak Chai"; init=PAD+u(len(title))+u(0)+title.hex(); out=cli("deploy","--from","carol","--wasm",D+"/x/fake.wasm","--arg","hex:"+init,"--name","fake"); assert "SUCCEEDED" in out,out; FAKE=open(D+"/contracts/fake").read().strip()
    out=cli("deploy","--from","carol","--wasm",C+"launch.wasm","--admin","carol","--arg","hex:"+init,"--name","owned"); assert "SUCCEEDED" in out,out; out=cli("deploy","--from","carol","--wasm",C+"launch.wasm","--arg","hex:"+init,"--name","copy"); assert "SUCCEEDED" in out,out
    b.click("#home"); until(b,"document.querySelectorAll('.row').length===2&&document.getElementById('hidden').textContent.startsWith('2 more on the list run other code')"); assert b.locator('.copy').count()==1 and b.locator('.row:first-child .copy').count()==1; shot(b,"list2"); print("a token with other code and one that its maker could replace are on the list, and not shown")
    b.evaluate("a=>go(a)",FAKE); said(b,"runs other code"); assert b.is_visible("#v-list"); b.click(".row:last-child"); until(b,"document.getElementById('facts').textContent.includes('the same name or symbol')")
    def refused(h,why): w.evaluate("say('m-act','')"); w.evaluate("h=>{location.hash=h}",h); until(w,"document.getElementById('m-act').className.includes('bad')"); assert why in text(w,"#m-act") and not w.locator("#cf[open]").count(),text(w,"#m-act")
    hx=lambda s: s.encode().hex(); refused(f"#launch-{T}-{hx('ABC Abc')}--","does not know"); refused(f"#launch-{'ab'*32}-{hx('ABC Abc')}--","does not know"); refused(f"#launch-{PAD}-{hx('abc Abc')}--","mistake"); refused(f"#launch-{PAD}-{hx('ABCDEF')}--","mistake"); refused(f"#launch-{PAD}-{hx('ABC Abc')}--{hx('<svg/>')}","not PNG"); refused(f"#launch-{PAD}-{hx('ABC Abc')}-ff-","mistake")
    n=api("account/"+PA)["nonce"]; w.evaluate("h=>{location.hash=h}",f"#launch-{PAD}-{hx('ABC Abc')}--"); asked(w); w.keyboard.press("Enter"); w.wait_for_selector("#cf",state="hidden"); w.wait_for_timeout(600); assert api("account/"+PA)["nonce"]==n
    # an order that came too late changes nothing
    c=card(T); w.evaluate("h=>{location.hash=h}",f"#call-{T}-buy-{u(ALL)}{u(2**40)}-5"); t=asked(w); assert "it would fail: fewer tokens" in t,t; sign(w,False); assert card(T)==c; print("dishonest links and orders that do not fit: nothing bought, nothing launched")
    # the largest that is allowed still fits into the gas the wallet buys
    big=b"\x89PNG\r\n\x1a\n"+os.urandom(4088); w.evaluate("h=>{location.hash=h}",f"#launch-{PAD}-{hx('ABCDEFGHIJ '+'n'*32)}-{hx('w'*280)}-{big.hex()}"); asked(w); m=sign(w); assert "is there" in m,m; print("the largest texts and picture fit")
    a.click("#home"); a.fill("#find","karak"); until(a,"document.querySelectorAll('.row').length===2"); a.fill("#find",""); a.click("[data-by=volume]"); assert "Karak" in text(a,".row strong"); a.set_viewport_size({"width":390,"height":844}); a.wait_for_timeout(300); assert a.evaluate("document.documentElement.scrollWidth<=innerWidth"); shot(a,"phone-list"); a.click(".row"); a.wait_for_timeout(2500); assert a.evaluate("document.documentElement.scrollWidth<=innerWidth"); shot(a,"phone-one"); a.click("#b-new"); assert a.evaluate("document.documentElement.scrollWidth<=innerWidth")
    a.click("#where summary"); a.fill("#node","http://127.0.0.1:1"); a.click("#b-where"); until(a,"document.getElementById('net').textContent.includes('does not answer')")
    assert not errs,errs
print("LAUNCHPAD: ALL PASS")
