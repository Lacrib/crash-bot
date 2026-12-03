## Evaluation de la stratégie de crash-game

### Stratégie `quarter-balance`

```typescript
const betAmount = (balance: number) => balance / 4;
const cashOutRule = (multiplier: number) => balance * 2;
```

### Stratégie `fifth-balance`

```typescript
const betAmount = (balance: number) => balance / 5;
const cashOutRule = (multiplier: number) => balance * 2;
```

### Stratégie `fixed`

```typescript
const betAmount = (balance: number) => balance;
const cashOutRule = (multiplier: number) => balance * 2;
```

### Stratégie `martingale`

```typescript
const betAmount = (balance: number, round: number) => balance / (2 ** round);
const cashOutRule = (multiplier: number) => balance * 2;
```

### Stratégie `paroli`

```typescript
const betAmount = (balance: number, round: number) => balance * (2 ** round);
const cashOutRule = (multiplier: number) => balance * 2;
```

### Stratégie `d'Alembert`

```typescript
const betAmount = (balance: number, round: number) => balance + (round * 10);
const cashOutRule = (multiplier: number) => balance * 2;
```

### Stratégie `labouchere`

```typescript
const betAmount = (balance: number, round: number) => balance + (round * 5);
const cashOutRule = (multiplier: number) => balance * 2;
```

### Stratégie `hedge`

```typescript
const betAmount = (balance: number, round: number) => balance / 2;
const cashOutRule = (multiplier: number) => balance * 2;
```

### Stratégie `reverse martingale`

```typescript
const betAmount = (balance: number, round: number) => balance / (2 ** round);
const cashOutRule = (multiplier: number) => balance * 2;
```

### Stratégie `reverse paroli`

```typescript
const betAmount = (balance: number, round: number) => balance * (2 ** round);
const cashOutRule = (multiplier: number) => balance * 2;
```

### Stratégie `reverse d'Alembert`

```typescript
const betAmount = (balance: number, round: number) => balance + (round * 10);
const cashOutRule = (multiplier: number) => balance * 2;
```

### Stratégie `reverse labouchere`

```typescript
const betAmount = (balance: number, round: number) => balance + (round * 5