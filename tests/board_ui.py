#!/usr/bin/env python3
"""The app apps/board as people use it: a page from another address, not from the node, that opens the wallet for everything that changes something.
Somebody without a wallet makes one on the way, writes, is tipped, takes a post down; what the wallet shows is what happens, to the coin. Then
dishonest pages: a link with a mistake, a contract that is not there, one that explains nothing, one question on top of another, a wallet that is
locked. And what the contract refuses.
usage: QCHAIN_NEW_CHAIN_PROTOCOL=6 bash tests/web_net.sh board_ui.py     (the contract asks for the time, which chains before protocol 6 do not have)
[SHOTS=<folder>] writes pictures. needs python playwright, google-chrome."""
import functools,http.server,json,os,struct,subprocess,threading,time,urllib.error,urllib.request
from playwright.sync_api import sync_playwright
A=os.environ.get("API","http://127.0.0.1:8590"); S=os.environ.get("SHOTS"); D=os.environ["DIR"]; B=os.environ["B"]; NODE=os.environ.get("NODE","127.0.0.1:9590"); ROOT=os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
def api(p,body=None): return json.load(urllib.request.urlopen(urllib.request.Request(A+"/api/"+p,data=body and json.dumps(body).encode())))
def cli(*a):
    r=subprocess.run([B,a[0],"--dir",D,"--node",NODE,*a[1:]],capture_output=True,text=True); return r.stdout+r.stderr
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self,*a): pass
web=http.server.ThreadingHTTPServer(("127.0.0.1",0),functools.partial(Quiet,directory=ROOT+"/apps/board")); threading.Thread(target=web.serve_forever,daemon=True).start()
out=cli("deploy","--from","alice","--wasm",ROOT+"/apps/board/board.wasm","--name","board"); assert "SUCCEEDED" in out,out
P=open(D+"/contracts/board").read().strip(); COIN=api("status")["coin"]; APP=f"http://127.0.0.1:{web.server_port}/#node={A}&board={P}"; u=lambda n: struct.pack("<Q",n).hex()
def view(m,i=""): r=api("view",{"contract":P,"method":m,"input":i}); assert r["ok"],r; return bytes.fromhex(r["return"])
def posts(before=2**63):
    b=view("page",u(before)+u(20)); at=8; out={}
    while at<len(b):
        n,l=struct.unpack("<QQ",b[at:at+16]); p=b[at+16:at+16+l]; at+=16+l; out[n]=dict(by=p[:32].hex(),tips=struct.unpack("<Q",p[40:48])[0],times=struct.unpack("<Q",p[48:56])[0],text=p[56:].decode())
    return out
bal=lambda a: api("account/"+a)["balance"]; spent=lambda a: sum(t["fee"] for t in api(f"account/{a}/transactions?way=out&limit=100")["transactions"])
with sync_playwright() as pw:
    br=pw.chromium.launch(executable_path="/usr/bin/google-chrome",args=["--no-sandbox"]); errs=[]
    def until(p,js,secs=40):
        for _ in range(secs*10):
            if p.evaluate(js): return
            p.wait_for_timeout(100)
        raise SystemExit("timeout: "+js+" | "+p.evaluate("document.body.innerText")[:900])
    def watch(p,name): p.on("pageerror",lambda e: errs.append(name+" JS "+str(e))); p.on("console",lambda m: errs.append(name+": "+m.text) if m.type=="error" and "Failed to load resource" not in m.text else None); return p
    shot=lambda p,n: S and (p.wait_for_timeout(250),p.screenshot(path=f"{S}/b-{n}.png"))
    text=lambda p,i: p.evaluate("i=>document.querySelector(i).textContent",i)
    def person(name):
        c=br.new_context(viewport={"width":1240,"height":860}); p=watch(c.new_page(),name); p.goto(APP); until(p,"document.getElementById('net').textContent.includes('written so far')"); return p
    def wallet(p,press,name):
        "press something in the app; the window that opens is the wallet"
        with p.expect_popup() as w: press()
        return watch(w.value,name)
    def make(w):
        w.click("#b-new"); w.check("#saved"); w.fill("#pw1","correct horse"); w.fill("#pw2","correct horse"); w.click("#b-create"); w.wait_for_selector("#v-main:not(.hide)",timeout=60000); return w.evaluate("keys.address")
    def coins(w,me): out=cli("send","--from","alice","--to",me,"--amount","300"); until(w,"acct&&acct.balance===300*MONEY.coin||acct&&acct.balance===300e6"); return out
    asked=lambda w: (w.wait_for_selector("#cf[open]",timeout=30000),w.wait_for_timeout(100),w.inner_text("#cf"))[2]
    def sign(w,good=True): w.click("#cf-yes"); until(w,f"document.getElementById('m-act').className.includes('{'ok' if good else 'bad'}')"); return text(w,"#m-act")

    # somebody without a wallet writes the first post
    a=person("ann"); assert "would be the first" in text(a,"#posts") and not a.is_visible("#more"); T="Salam! <b>first</b> <img src=x onerror=BAD=1>\n🎉 2 < 3 & \"fine\""; a.fill("#text","é"*251); assert a.is_disabled("#b-post") and text(a,"#left")=="2 too many"; a.fill("#text",T)
    w=wallet(a,lambda:a.click("#b-post"),"ann's wallet"); PA=make(w); until(w,"document.getElementById('m-act').textContent.includes('Not enough coins')"); assert not w.locator("#cf[open]").count()
    need=float(text(w,"#m-act").split("needs ")[1].split(",")[0]); assert need<2,need; coins(w,PA); c0=bal(PA); shot(a,"asked")
    a.click("#b-post"); t=asked(w); assert "An app asks: Post?" in t and "2 < 3" in t and P in t.replace("\n","") and "Another page wrote this" in t and "nobody has checked" in t and "0 coins" in t,t; assert w.evaluate("document.activeElement.value")=="no"; shot(w,"sign")
    w.keyboard.press("Enter"); w.wait_for_selector("#cf",state="hidden"); a.wait_for_timeout(2500); assert api("account/"+PA)["nonce"]==0 and not posts(); print("no wallet, no coins, then a look and a no: nothing happened")
    t0=time.time(); a.click("#b-post"); asked(w); m=sign(w); assert "go back to the app" in m,m; until(a,"document.getElementById('say').textContent.includes('Pinned up')"); print(f"from the button to the post on the board: {time.time()-t0:.1f} s, {spent(PA)/COIN} coins fee, {(c0-bal(PA)-spent(PA))/COIN} deposit")
    p1=posts()[1]; assert p1["by"]==PA and p1["text"]==T; assert a.inner_text("article p")==T and a.evaluate("typeof BAD")=="undefined" and a.input_value("#text")==""

    # another one tips; the coins are with the writer, none with the board
    b=person("ben"); until(b,"document.querySelectorAll('article').length===1"); w2=wallet(b,lambda:b.click("article button:has-text('Give 5')"),"ben's wallet"); PB=make(w2); coins(w2,PB); a0,b0=bal(PA),bal(PB)
    b.click("article button:has-text('Give 5')"); t=asked(w2); assert "An app asks: Tip?" in t and "5 coins" in t and "writer of this post" in t,t; sign(w2); until(b,"document.getElementById('say').textContent.includes('with the writer')"); assert bal(PA)==a0+5*COIN and posts()[1]["tips"]==5*COIN and posts()[1]["times"]==1
    assert abs(b0-bal(PB)-5*COIN-spent(PB))==0,(b0,bal(PB),spent(PB)); until(a,"document.querySelector('.tips b').textContent==='5 coins from 1 tip'"); shot(a,"tipped"); board0=bal(P); assert board0==0,board0; print("a tip of 5: the writer has 5 more, the board 0, and the other page shows it by itself")
    # one's own: said before signing, and refused by the chain if signed all the same
    n0=bal(PA); a.click("article button:has-text('Give 1')"); t=asked(w); assert "it would fail: this post is your own" in t,t; m=sign(w,False); assert "refused" in m and "Only the fee" in m,m; assert posts()[1]["tips"]==5*COIN and bal(PA)<n0
    # taking down: only the writer
    link=lambda m,i="",c="0",x=None: f"#call-{x or P}-{m}-{i}-{c}"; to=lambda w,h: w.evaluate("h=>{location.hash=h}",h)
    to(w2,link("remove",u(1))); assert "only its writer can do this" in asked(w2); w2.click("#cf button[value=no]"); w2.wait_for_selector("#cf",state="hidden")
    to(w,link("remove",u(1))); asked(w); sign(w); assert posts()=={} and struct.unpack("<Q",view("count"))[0]==1; until(a,"document.querySelector('.none')!==null"); print("a post is taken down by its writer and by nobody else")

    # pages that mean harm
    def refused(w,h,why): w.evaluate("say('m-act','')"); to(w,h); until(w,"document.getElementById('m-act').className.includes('bad')"); assert why in text(w,"#m-act") and not w.locator("#cf[open]").count(),text(w,"#m-act")
    i=next(i for i,c in enumerate(w.evaluate("a=>Q.withCheck(a)",P)) if c.isupper()); c=w.evaluate("a=>Q.withCheck(a)",P); refused(w,link("tip",u(1),"1",c[:i]+c[i].lower()+c[i+1:]),"mistake"); refused(w,link("tip",u(1),"1","ab"*32),"not on this network"); refused(w,link("post","41","999999"),"Not enough coins")
    qtk=open(D+"/contracts/qtk").read().strip(); to(w,link("transfer",PB+u(5),"0",qtk)); t=asked(w); assert "does not explain these values" in t and PB in t.replace("\n",""),t; w.click("#cf button[value=no]"); w.wait_for_selector("#cf",state="hidden"); w.wait_for_timeout(300)
    n0=api("account/"+PA)["nonce"]; to(w,link("post","41")); t=asked(w); assert "“A”" in t; to(w,link("tip",u(1),"400")); w.wait_for_timeout(1500); assert w.inner_text("#cf")==t,"a second question took the place of the first"; w.click("#cf button[value=no]"); w.wait_for_timeout(1200); assert not w.locator("#cf[open]").count()
    for h in ("#call-"+P,link("post","4"),link("post","41","-5"),link("po st","41"),link("post","41","1e9"),link("post","41","0")+"<script>"): to(w,h); w.wait_for_timeout(150); assert not w.locator("#cf[open]").count(),h
    w.evaluate("lock()") if w.evaluate("typeof lock==='function'") else w.click("text=Lock"); w.wait_for_selector("#upw",state="visible"); to(w,link("post","42")); w.wait_for_timeout(800); assert not w.locator("#cf[open]").count(); w.fill("#upw","correct horse"); w.keyboard.press("Enter"); assert "“B”" in asked(w); w.click("#cf button[value=no]"); w.wait_for_timeout(300)
    assert api("account/"+PA)["nonce"]==n0 and "correct horse" not in a.content(); print("dishonest links: nothing signed, one question at a time, and only when unlocked")

    # what the contract refuses
    def no(m,i,why,amount=0):
        r=api("try",{"contract":P,"method":m,"input":i,"amount":amount,"caller":PA}); assert not r["ok"] and why in r["error"],(m,r)
    no("post","","write something"); no("post","61"*501,"at most 500"); no("post","ff","not text"); no("post","61","takes no coins",1); no("tip",u(1),"some coins"); no("tip",u(9),"no such post",5); no("tip",u(1)+"00","",5); no("tip","01","",5); no("remove",u(0),"no such post"); no("page","00","");
    try: r=api("try",{"contract":P,"method":"init","input":"","amount":0,"caller":PA}); assert not r["ok"],r
    except urllib.error.HTTPError as e: assert e.code==400
    assert api("try",{"contract":P,"method":"post","input":"61"*500,"amount":0,"caller":PA})["ok"]; print("the contract's refusals ok")
    # a node that is gone, another board
    a.click("#where summary"); a.fill("#node","http://127.0.0.1:1"); a.click("#b-where"); until(a,"document.getElementById('net').textContent.includes('does not answer')"); a.fill("#node",A); a.fill("#board",qtk); a.click("#b-where"); until(a,"!/Looking|does not answer/.test(document.getElementById('net').textContent)"); a.fill("#board",P); a.click("#b-where"); until(a,"document.getElementById('net').textContent.includes('written so far')")
    a.set_viewport_size({"width":390,"height":844}); assert a.evaluate("document.documentElement.scrollWidth<=innerWidth")
    assert not errs,errs
print("BOARD: ALL PASS")
