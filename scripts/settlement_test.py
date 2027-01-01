"""Run only via benchmarks.sh. Fixtures never access the application database."""
import concurrent.futures, datetime, hashlib, hmac, json, os, pathlib, secrets, socket, subprocess, sys, threading, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import requests, lending_fixture

work = pathlib.Path(sys.argv[1])
env = os.environ
assert env["PGHOST"] == "localhost" and env["PGPORT"] != "5432" and env["PGUSER"] == "postgres"
assert __debug__
db = "denpay_test_" + secrets.token_hex(5)
subprocess.run(["createdb", db], check=True)

def sql(query):
    return subprocess.check_output(["psql", "-XAtq", "-v", "ON_ERROR_STOP=1", "-d", db, "-c", query],text=True).strip()

def port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1",0))
        return sock.getsockname()[1]

wallet = "fixture-wallet"
mint = "fixture-token"
usdc = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"
def token(k,amount):
    return dict(owner=wallet,mint=k,uiTokenAmount=dict(amount=str(amount*1000000),decimals=6))

class Mock(BaseHTTPRequestHandler):
    def log_message(self,*args): pass
    def answer(self,obj):
        self.send_response(200)
        self.send_header("Content-Type","application/json")
        self.end_headers()
        self.wfile.write(json.dumps(obj).encode())
    def do_GET(self):
        self.answer(lending_fixture.get(self.path))
    def do_POST(self):
        body=json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        if self.path.startswith("/ktx/klend/"):
            return self.answer(dict(transaction="fixture"))
        if self.path.endswith("/payments"):
            if body.get("amount_usd")==90:
                return self.answer(dict(id="loan-order",price_usd="90",pay_amount="91",pay_address="fixture"))
            return self.answer(dict(id="harvest",price_usd=35,pay_amount=36,pay_address="fixture"))
        method=body.get("method")
        result=None
        if method=="simulateTransaction":
            result=dict(value=dict(err=None,replacementBlockhash=dict(blockhash="fixture")))
        if method=="getAccountInfo":
            result=dict(value=dict(owner="AddressLookupTab1e1111111111111111111111111",data=["table"]))
        if method=="getTransaction":
            sig=body["params"][0]
            idx=int(sig[-1])
            buy=idx!=3
            qty=1 if idx>=4 else 10
            cost=2 if idx>=4 else 200
            before,after=([token(usdc,cost)],[token(mint,qty)]) if buy else ([token(mint,10)],[token(usdc,300)])
            result=dict(slot=idx,blockTime=int(time.time()),transaction=dict(signatures=[sig],message=dict(instructions=[dict(programId="fixture-router" if idx!=5 else "unknown",accounts=[wallet])],accountKeys=[dict(pubkey=wallet,signer=True)])),meta=dict(err=None,preTokenBalances=before,postTokenBalances=after))
            if idx==6:
                result["transaction"]["message"]["instructions"]=[dict(programId="KLend2g3cP87fffoy8q1mQqGKjrxjC8boSyAYavgmjD",accounts=[wallet,"ob",lending_fixture.MARKET,"auth",lending_fixture.USDC,usdc],data="LwhBfie12PU3EgB3zqQVLB")]
                result["meta"]=dict(err=None,preTokenBalances=[],postTokenBalances=[token(usdc,99)])
        if method=="getTokenAccountsByOwner":
            result={"value":[{"account":{"data":{"parsed":{"info":dict(mint=usdc,owner=wallet,state="initialized",tokenAmount={"amount":"1500000000"})}}}}]}
        self.answer({"result":result})

server=ThreadingHTTPServer(("127.0.0.1",0),Mock)
threading.Thread(target=server.serve_forever,daemon=True).start()
upstream="http://127.0.0.1:"+str(server.server_port)
bind="127.0.0.1:"+str(port())
base="http://"+bind
key=secrets.token_hex(24)
config=dict(DENPAY_LOCAL_FIXTURES="1",DENPAY_TEST_KAMINO=upstream,DENPAY_SWAP_PROGRAMS="fixture-router",APP_ENV="test",APP_URL=base,BIND_ADDR=bind,DATABASE_URL=f"postgres://postgres:{env['PGPASSWORD']}@localhost:{env['PGPORT']}/{db}",VIBED_MODE="sandbox",VIBED_BASE_URL=upstream,VIBED_TEST_API_KEY="vbd_test_dummy",VIBED_WEBHOOK_SECRET=key,SESSION_SECRET=key,TELEGRAM_BOT_TOKEN="",TELEGRAM_ADMIN_CHAT_ID="",SOLANA_RPC_PRIMARY=upstream,SOLANA_RPC_FALLBACK=upstream,FRONTEND_DIST_DIR=str(work),VIBED_TERMINAL_KEY="fixture",RUST_LOG="error")
app=subprocess.Popen(["backend/target/debug/denpay-server"],env=config,stdout=open(work/"test.log","w"))
def hook(event,bad=False):
    data=json.dumps(event).encode()
    sig=hmac.new(key.encode(),data,"sha256").hexdigest()
    return requests.post(base+"/webhooks/vibed",data=data,headers={"X-Vibed-Signature":"bad" if bad else sig},timeout=10)
def post(path,body,expected=200):
    res=requests.post(base+"/api/"+path,json=body,cookies={"denpay_session":key},timeout=10)
    assert res.status_code==expected,(path,res.status_code,res.text)
    return res.json()
try:
    for _ in range(150):
        try:
            if requests.get(base+"/healthz",timeout=1).ok:break
        except requests.ConnectionError:time.sleep(.1)
    else:raise RuntimeError("Test server did not start")
    probe=subprocess.run(["backend/target/debug/denpay-server"],env={**config,"BIND_ADDR":"127.0.0.1:"+str(port()),"VIBED_MODE":"live","VIBED_LIVE_API_KEY":"vbd_live_dummy"},capture_output=True,timeout=10)
    assert probe.returncode!=0 and b"This build requires Vibed Sandbox" in probe.stderr,probe.stderr
    result=requests.get(base+"/api/demo?floor=1000&buffer=5&split=35&shock=25",timeout=5).json()
    assert float(result["shield"]["safe_spend_ceiling_usd"])==56.52
    assert float(result["loaded"])==35 and float(result["remaining"])==16.60
    assert float(result["dca"]["total_added_usd"])==.97 and result["risk"]["should_freeze_cards"]
    uid=sql("insert into users(client_ref,wallet_address) values('test','fixture-wallet') returning id")
    sql(f"""insert into auth_sessions(user_id,token_hash,expires_at) values('{uid}','{hashlib.sha256(key.encode()).hexdigest()}',now()+interval '1 hour');
    insert into virtual_cards(user_id,vibed_card_id,activation_pending,balance_usd) values('{uid}','test',false,100);
    insert into vault_profiles(user_id) values('{uid}');
    insert into payment_orders(user_id,vibed_payment_id,idempotency_key,purpose,amount_usd,price_usd,pay_amount_usdc,pay_address) values('{uid}','short','a','card',50,50,50,'x');
    insert into cross_chain_intents(user_id,provider,source_chain_id,source_chain_name,source_token,amount_in,expected_usdc_out,destination_address,payment_order_id)
    select user_id,'test',8453,'Base','USDC','50',50,'x',id from payment_orders;""")
    event=dict(id="event",type="card.transaction",data=dict(card_id="test",transaction_id="tx",amount_usd=-18.40,status="success"))
    assert hook(event,True).status_code==401
    assert hook(dict(event,livemode=True)).status_code==403
    sql("alter table dca_queue add constraint fail_once check(false)")
    assert hook(event).status_code==500
    assert sql("select count(*) from webhook_events")=="0"
    assert sql("select balance_usd=100 from virtual_cards")=="t"
    sql("alter table dca_queue drop constraint fail_once")
    assert hook(event).ok
    def duplicate(i):
        assert hook(event).json()["duplicate"]
    with concurrent.futures.ThreadPoolExecutor(12) as pool:
        list(pool.map(duplicate,range(1000)))
    assert hook(dict(event,id="redelivery")).ok
    assert sql("select count(*)=1 and sum(accrued_usd)=0.97 from dca_queue")=="t"
    assert sql("select balance_usd=81.60 from virtual_cards")=="t"
    assert sql("select count(*) from card_transactions")=="1"
    for i in range(2):
        assert hook(dict(id=f"short{i}",type="payment.underpaid",data=dict(payment=dict(id="short",received_usdc="48.123456")))).ok
    assert sql("select count(*)=1 and sum(amount_usd)=48.123456 from user_credit_ledger")=="t"
    assert sql("select status from cross_chain_intents")=="underpaid"
    sql(f"""insert into payment_orders(user_id,vibed_payment_id,idempotency_key,purpose,vibed_card_id,amount_usd,price_usd,pay_amount_usdc,pay_address) values('{uid}','ok','b','topup','test',20,20,20,'x');
    insert into cross_chain_intents(user_id,provider,source_chain_id,source_chain_name,source_token,amount_in,expected_usdc_out,destination_address,payment_order_id)
    select user_id,'test',8453,'Base','USDC','20',20,'x',id from payment_orders where vibed_payment_id='ok';""")
    for i,status in enumerate(["completed","completed","failed"]):
        assert hook(dict(id=f"ok{i}",type="payment."+status,data=dict(payment=dict(id="ok",card_id="test",received_usdc="20")))).ok
    assert sql("select balance_usd=101.60 from virtual_cards")=="t"
    assert sql("select count(*) from cross_chain_intents where status='completed'")=="1"
    assert sql("select count(*) from user_credit_ledger")=="1"
    def signature(i):return "1"*63+str(i)
    post("vault/swaps",dict(mint=mint,signature=signature(5)),409)
    for i in [2,3]:
        result=post("vault/swaps",dict(mint=mint,signature=signature(i)))
    assert float(result["realized"])==100
    harvest=dict(signature=signature(3),split_to_card_pct="0.35")
    sql("update vault_profiles set principal_floor_usd=1500")
    post("vault/harvest",harvest,409)
    sql("update vault_profiles set principal_floor_usd=1000")
    assert float(post("vault/harvest",harvest)["allocated"])==35
    post("vault/harvest",harvest,409)
    ids=sql(f"insert into dca_queue(user_id,target_mint,target_symbol,accrued_usd,source_type) select '{uid}','fixture-token','TEST',2,'roundup' from generate_series(1,2) returning id").splitlines()
    batch=dict(mint=mint,ids=ids,on_chain=True,signature=signature(4))
    post("vault/dca/execute",batch,409)
    batch["ids"]=ids[:1]
    post("vault/dca/execute",batch)
    assert post("vault/dca/execute",batch)["duplicate"]
    batch["ids"]=ids[1:]
    post("vault/dca/execute",batch,409)
    assert sql("select count(*) from dca_queue where status='executed'")=="1"
    lending_fixture.exercise(base,key,post,sql)
    report=dict(measured=datetime.datetime.now(datetime.timezone.utc).isoformat(),scenarios=json.loads((work/"scenarios").read_text()),providers=json.loads((work/"providers").read_text()),replays=1000,checks=["Database and webhook mode isolation","Demo calculation and freeze","Invalid signature rejected","Rollback and retry","Single debit and accrual","Underpayment credit and bridge state","Single top-up and late failure ignored","Unknown router rejected","Verified cost basis","Principal floor enforced","Single harvest per sale","DCA amount and replay checks","Kamino interest baseline and share changes","LTV guard and four lending operations","Watch preferences and unverified top-up rejection"])
    (work/"report").write_text(json.dumps(report,indent=2)+"\n")
finally:
    app.terminate()
    app.wait(timeout=10)
    server.shutdown()
