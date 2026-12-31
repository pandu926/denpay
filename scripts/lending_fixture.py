"""Kamino responses for the local settlement harness only."""
import time
MARKET="7u3HeHxYDLhnCoErrtycNokbQYbWGzLs6JSDqGAv5PfF"
SOL="d4A2prbA2whesmvHaL88BH6Ewn5N4bTSU2Ze8P6Bc4Q"
USDC="D6q6wuQSrifJKZYpR1M8R4YawnLDtDsMmWM1NbBmgJ59"
MINT="EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"
WRAPPED="So11111111111111111111111111111111111111112"
OBLIGATION="11111111111111111111111111111111"
amount="500"
shares="440000000"
asset="USDC"
def get(path):
    if path.endswith("/reserves/metrics"):
        return [dict(reserve=k, liquidityTokenMint=m, supplyApy="0.03", borrowApy="0.05",
                     totalSupply="10", totalSupplyUsd=u, maxLtv="0.75")
                for k,m,u in [(USDC,MINT,"10"),(SOL,WRAPPED,"1000")]]
    if path.endswith("/obligations"):
        return [dict(obligationAddress=OBLIGATION, state=dict(tag="0",owner="fixture-wallet",
                    lendingMarket=MARKET,deposits=[dict(depositReserve=USDC if asset=="USDC" else SOL,
                    depositedAmount=shares)]))]
    if path.endswith("/loans/"+OBLIGATION):
        cash=asset=="USDC"
        deposit=dict(reserve=USDC if cash else SOL,tokenMint=MINT if cash else WRAPPED,
            tokenValue=amount if cash else "1000",tokenAmount=amount if cash else "10",
            tokenPrice=1 if cash else 100,maxWithdrawableAmount=amount if cash else "8",oracleStatus="live")
        borrow=dict(reserve=USDC,tokenMint=MINT,tokenValue="100",tokenAmount="100",oracleStatus="live")
        return dict(timestamp=int(time.time()*1000),loanId=OBLIGATION,user="fixture-wallet",marketId=MARKET,
           elevationGroup=0,loanInfo=dict(currentLtv=0 if cash else .1,maxLtv=.74,liquidationLtv=.8,
           collateral=dict(deposits=[deposit]),debt=dict(borrows=[] if cash else [borrow])))
    return {}

def exercise(base, key, post, sql):
    import requests
    global amount,shares,asset
    def account():
        r=requests.get(base+"/api/lending/account",cookies={"denpay_session":key},timeout=5)
        assert r.ok,r.text
        return r.json()
    assert requests.get(base+"/api/lending/account",timeout=5).status_code==401
    assert float(account()["interest"])==0
    amount="512.345"
    assert float(account()["interest"])==12.34
    shares="445000000"
    assert float(account()["interest"])==0
    intent=dict(operation="deposit",asset="USDC",amount="10",wallet="fixture-wallet")
    def test(code=200, **args):
        return post("lending/prepare",{**intent,**args},code)
    test(403,wallet="wrong")
    test(400,amount="0.0000001")
    test(409,operation="borrow")
    assert test()["wallet"]=="fixture-wallet"
    test(operation="withdraw")
    asset="SOL"
    test(409,operation="borrow",amount="200")
    assert float(test(operation="borrow",amount="100")["riskEstimate"])==.201
    test(operation="repay",amount="50")
    test(409,operation="withdraw",asset="SOL",amount="7")
    post("lending/watch",dict(enabled=True,freeze_cards=False))
    assert account()["watch"]["freeze_cards"] is False
    post("lending/watch",dict(enabled=False,freeze_cards=False))
    assert sql("select count(*) from lending_watch")=="0"
    post("cards/payment",dict(purpose="topup",amount_usd=10,card_id="test",lending_signature="unknown"),409)
    sig="1"*63+"6"
    receipt=dict(signature=sig,intent=dict(intent,operation="borrow",amount="100"))
    for _ in range(2):
        result=post("lending/status",receipt)
        assert result["status"]=="finalized" and float(result["topup"])==90
    assert sql("select count(*) from lending_activity")=="1"
    payment=dict(purpose="topup",amount_usd=90,card_id="test",lending_signature=sig)
    post("cards/payment",dict(payment,amount_usd=100),409)
    assert post("cards/payment",payment)["payment"]["id"]=="loan-order"
    post("cards/payment",payment,409)
    assert sql("select count(*) from payment_orders where vibed_payment_id='loan-order'")=="1"
