
import config from './src/payload.config'
import { getPayload } from 'payload'
import { createInterface } from 'node:readline/promises'
import { stdin, stdout } from 'node:process'

const rl = createInterface({ input: stdin, output: stdout })

async function main() {
  try {
    const email = (await rl.question('Admin email: ')).trim()
    const password = await rl.question('New password: ')

    if (!email || password.length < 8) {
      throw new Error('Enter an email and a password of at least 8 characters.')
    }

    const payload = await getPayload({ config })

    const result = await payload.find({
      collection: 'users',
      where: {
        email: { equals: email },
      },
      limit: 1,
    })

    if (result.docs.length === 0) {
      throw new Error('No user found with that email. No changes made.')
    }

    await payload.update({
      collection: 'users',
      id: result.docs[0].id,
      data: { password },
    })

    console.log('Password updated successfully.')
  } finally {
    rl.close()
  }
}

main().catch((error) => {
  console.error('Password reset failed:', error.message)
  process.exitCode = 1
})
