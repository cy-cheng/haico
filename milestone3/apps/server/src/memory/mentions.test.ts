import assert from 'node:assert/strict'
import test from 'node:test'
import { readableMentions } from './mentions.js'

test('mention markup in a post becomes the member name, or nothing for the bot and unknown users', () => {
  const members = [{ id: '410', name: 'Ben' }]
  assert.equal(readableMentions('<@900000000000000001> 星巴克', members), '星巴克')
  assert.equal(readableMentions('<@!900000000000000001>  星巴克 <@410> 你覺得呢', members), '星巴克 @Ben 你覺得呢')
  assert.equal(readableMentions('<@&555> hello\n<@900> https://x.test/a', members), 'hello\nhttps://x.test/a')
  assert.equal(readableMentions('no mention here', members), 'no mention here')
})
