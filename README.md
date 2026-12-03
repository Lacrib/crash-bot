## Evaluation de la stratégie de crash-game

### Stratégie `quarter-balance`

```typescript
const betAmount = (balance: number) => balance / 4;
const autoCashOut = (balance: number) => balance * 2;

const quarterBalanceStrategy = async (balance: number, interval: number) => {
  while (true) {
    const bet = betAmount(balance);
    await new Promise(resolve => setTimeout(resolve, interval * 60 * 1000));
    if (balance <= autoCashOut(balance)) {
      console.log('Cash out!');
      break;
    }
    // Place next bet
  }
};
```

### Stratégie `fifth-balance`

```typescript
const betAmount = (balance: number) => balance / 5;
const lastBetTime = new Date(0);

const fifthBalanceStrategy = async (balance: number, interval: number) => {
  while (true) {
    const bet = betAmount(balance);
    lastBetTime = new Date();
    await new Promise(resolve => setTimeout(resolve, interval * 60 * 1000));
    if (new Date() - lastBetTime >= 5 * 60 * 1000) {
      // Place next bet
    } else if (balance <= bet) {
      console.log('Cash out!');
      break;
    }
  }
};
```

### Stratégie `fixed`

```typescript
const fixedBetAmount = 10;

const fixedStrategy = async (balance: number, interval: number) => {
  while (true) {
    const bet = fixedBetAmount;
    await new Promise(resolve => setTimeout(resolve, interval * 60 * 1000));
    if (balance <= bet) {
      console.log('Cash out!');
      break;
    }
    // Place next bet
  }
};
```

### Stratégie `martingale`

```typescript
const initialBetAmount = 10;
const multiplier = 2;

const martingaleStrategy = async (balance: number, interval: number) => {
  let betAmount = initialBetAmount;
  while (true) {
    const bet = betAmount;
    await new Promise(resolve => setTimeout(resolve, interval * 60 * 1000));
    if (balance <= bet) {
      console.log('Cash out!');
      break;
    }
    betAmount *= multiplier;
  }
};
```

### Stratégie `paroli`

```typescript
const initialBetAmount = 10;
const multiplier = 3;

const paroliStrategy = async (balance: number, interval: number) => {
  let betAmount = initialBetAmount;
  while (true) {
    const bet = betAmount;
    await new Promise(resolve => setTimeout(resolve, interval * 60 * 1000));
    if (balance <= bet) {
      console.log('Cash out!');
      break;