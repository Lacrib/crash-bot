## Evaluation de la stratégie de crash-game

### Stratégie `quarter-balance`

```javascript
const betAmount = (balance / 4);
const interval = 30 * 60 * 1000; // 30 minutes
const autoCashOut = 2;

// ...

const bet = betAmount;
const cashOut = autoCashOut;
```

### Stratégie `fifth-balance`

```javascript
const betAmount = (balance / 5);
const interval = 5 * 60 * 1000; // 5 minutes
const minInterval = 5 * 60 * 1000; // 5 minutes

// ...

const bet = betAmount;
const cashOut = minInterval;
```

### Stratégie `fixed`

```javascript
const betAmount = 10;
const interval = 30 * 60 * 1000; // 30 minutes
const autoCashOut = 2;

// ...

const bet = betAmount;
const cashOut = autoCashOut;
```

### Stratégie `martingale`

```javascript
const betAmount = 10;
const interval = 30 * 60 * 1000; // 30 minutes
const autoCashOut = 2;
const martingaleRatio = 2;

// ...

const bet = betAmount;
const cashOut = autoCashOut;
const martingale = betAmount * martingaleRatio;
```

### Stratégie `paroli`

```javascript
const betAmount = 10;
const interval = 30 * 60 * 1000; // 30 minutes
const autoCashOut = 2;
const paroliRatio = 3;

// ...

const bet = betAmount;
const cashOut = autoCashOut;
const paroli = betAmount * paroliRatio;
```

### Stratégie `telesa`

```javascript
const betAmount = 10;
const interval = 30 * 60 * 1000; // 30 minutes
const autoCashOut = 2;
const telesaRatio = 2;

// ...

const bet = betAmount;
const cashOut = autoCashOut;
const telesa = betAmount * telesaRatio;
```