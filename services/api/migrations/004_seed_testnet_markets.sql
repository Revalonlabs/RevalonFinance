-- Seed active testnet markets for the in-house MockCTF faucet.
--
-- Real Polymarket allowlisting uses the market's CTF conditionId plus YES/NO
-- position token IDs from Gamma/CLOB APIs. On Amoy we use deterministic mock
-- condition IDs and MockCTF.tid(conditionId, indexSet), where indexSet 1 = YES
-- and 2 = NO. These rows let /faucet show markets immediately and let
-- /portfolio classify freshly minted faucet positions.

INSERT INTO markets (
  condition_id,
  title,
  yes_token_id,
  no_token_id,
  source,
  status,
  maturity_ts,
  notes
) VALUES
(
  '0x1111111111111111111111111111111111111111111111111111111111111111',
  'Will BTC close above $100k on testnet?',
  '56954724949180475957619897643844151921183964628091551685644289728461160997122',
  '93731497804586211142012339540458496015097237179026742090292219025263451701051',
  'polymarket',
  'active',
  1798761600,
  'Seeded Amoy MockCTF market. For mainnet, replace with Gamma/CLOB condition/token IDs.'
),
(
  '0x2222222222222222222222222222222222222222222222222222222222222222',
  'Will ETH close above $3k on testnet?',
  '97990157085920074789133274182516260261801278863370838926612017586756265932372',
  '12813328812250549786327035166915885287400476926462226129003263159502828166708',
  'polymarket',
  'active',
  1798761600,
  'Seeded Amoy MockCTF market. For mainnet, replace with Gamma/CLOB condition/token IDs.'
),
(
  '0x3333333333333333333333333333333333333333333333333333333333333333',
  'Will Polygon volume rise this week?',
  '93801493469632335013517181700162462701389922718547500082447292979918002299899',
  '44069606377991469160460938397317120854749204254286543102510178515520424088701',
  'polymarket',
  'active',
  1798761600,
  'Seeded Amoy MockCTF market. For mainnet, replace with Gamma/CLOB condition/token IDs.'
)
ON CONFLICT (condition_id) DO UPDATE SET
  title = EXCLUDED.title,
  yes_token_id = EXCLUDED.yes_token_id,
  no_token_id = EXCLUDED.no_token_id,
  source = EXCLUDED.source,
  status = EXCLUDED.status,
  maturity_ts = EXCLUDED.maturity_ts,
  notes = EXCLUDED.notes,
  updated_at = now();
