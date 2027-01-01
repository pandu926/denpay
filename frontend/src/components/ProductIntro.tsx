import { ArrowRight, ArrowUpRight } from 'lucide-react';

export function ProductIntro() {
  return (
    <section className="productIntro" aria-labelledby="product-title">
      <div>
        <h2 id="product-title">Fund a virtual card with trading profits.</h2>
        <p>
          Pay for everyday purchases without selling the SOL you want to hold. Set a reserve, choose
          how much profit to spend and save spare change toward more SOL.
        </p>
        <div className="introActions">
          <a className="btn primary" href="/demo?step=profit">
            Try the split <ArrowRight size={16} />
          </a>
          <a className="textlink" href="/smart-account">
            Kamino refill on Devnet <ArrowUpRight size={15} />
          </a>
        </div>
      </div>
      <figure className="profitExample">
        <figcaption className="row">
          <strong>$100 trading profit</strong>
          <span>Demo · No wallet</span>
        </figcaption>
        <div aria-hidden="true" className="profitBar">
          <i />
          <i />
          <i />
        </div>
        <dl>
          <div>
            <dt>Virtual card</dt>
            <dd>$35</dd>
          </div>
          <div>
            <dt>Loan repayment</dt>
            <dd>$60</dd>
          </div>
          <div>
            <dt>Wallet</dt>
            <dd>$5</dd>
          </div>
        </dl>
      </figure>
    </section>
  );
}
