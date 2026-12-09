const FLUX_URL = 'https://isengard.fluxcontrol.com.br/api/graphql'

export const STAGES = Object.freeze({
  PUBLISH: 'b15af340-425c-444f-8fc6-8187e2b3010b',
  MERGED: '197e0fd9-ef45-4baa-94aa-e50b2a86b9d5',
  LIVE: '90c58464-98f9-48e7-82de-1e4f21b3569d'
})

export const PIPES = Object.freeze({
  GRID_PROJECT: 'e1e2a518-ad83-4a3b-8fd6-3b42bd4d5151'
})

export async function post (body) {
  if (!process.env.FLUX_TOKEN) throw new Error('FLUX_TOKEN não configurado. Defina FLUX_TOKEN no ~/.theo/.env (veja .env.example).')

  const response = await fetch(FLUX_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': process.env.FLUX_TOKEN
    },
    body: JSON.stringify(body)
  })

  const text = await response.text()
  let json
  try {
    json = JSON.parse(text)
  } catch {
    // non-json body, e.g. a gateway error page: reported below through the status check
  }

  if (json?.errors) console.error('GraphQL Errors:', JSON.stringify(json.errors, null, 2))

  if (!response.ok) {
    const message = `Flux request failed with status ${response.status}: ${text}`
    if (!json?.errors) console.error('Error:', message)
    throw new Error(message)
  }

  // Flux answers HTTP 200 with an `errors` array when the query itself fails
  if (json?.errors) throw new Error('Flux GraphQL error: ' + json.errors.map((error) => error.message).join('; '))

  return json
}

class FluxClient {
  /**
   *
   * @param {Object} params
   * @param {string} params.stageId - ID of the stage to fetch cards from
   * @param {string[]} [params.labelsIds] - Types of labels to filter cards
   * @param {archived} [params.archived] - Whether to include archived cards (default: false)
   * @param {number} [params.take] - Number of items to fetch (default: 10)
   * @param {number} [params.skip] - Number of items to skip (default: 0)
   * @returns {Promise<Array>}
   * @description Fetches unopened cards from a specific stage in Flux.
   * @returns
   */
  async getUnopenedCards ({ stageId, skip = 0, take = 10, labelsIds = [], archived = false }) {
    const response = await post({
      operationName: 'GetUnopenedCards',
      variables: {
        stageId,
        take,
        sort: { field: 'index', order: 'asc' },
        skip,
        where: {
          labelsFilterBehavior: 'some',
          archived,
          labelsIds
        }
      },
      query: `#graphql
        query GetUnopenedCards($where: FiltersCardsInput, $sort: UnopenedCardsSortInput, $stageId: ID!, $skip: Int, $take: Int) {
          unopenedCards(
            where: $where
            stageId: $stageId
            skip: $skip
            take: $take
            sort: $sort
          ) {
            items {
              id
              name
              description
              pipe {
                id
                name
              }
              currentStage {
                id
                name
              }
              labels {
                label {
                  id
                  name
                }
              }
            }
          }
        }
      `
    })

    return response.data.unopenedCards.items
  }

  async moveCardToStage ({ cardId, afterStageId, beforeStageId, nextCardId }) {
    const response = await post({
      operationName: 'MoveCardAxisX',
      variables: {
        moveCardToStageArgs: {
          cardId,
          afterStageId,
          beforeStageId,
          nextCardId
        }
      },
      query: `#graphql
        mutation MoveCardAxisX($moveCardToStageArgs: MoveCardToStageInput!) {
          moveCardToStage(moveCardToStageArgs: $moveCardToStageArgs) {
            id
            __typename
          }
        }
      `
    })

    return response.data
  }

  async createCardComment ({ cardId, content }) {
    const response = await post({
      operationName: 'CreateCardComment',
      variables: {
        input: {
          cardId,
          content
        }
      },
      query: `#graphql
        mutation CreateCardComment($input: CreateCardCommentInput!) {
          createCardComment(input: $input) {
            id
            __typename
          }
        }
      `
    })

    return response.data.createCardComment
  }

  async getCardFields ({ cardId }) {
    const response = await post({
      operationName: 'GetStartFormFields',
      variables: {
        cardId
      },
      query: `#graphql
        query GetStartFormFields($cardId: ID!) {
          card(id: $cardId) {
            fields {
              id
              type
              title
              value
            }
          }
        }
      `
    })

    return response.data.card.fields
  }

  async archiveCard ({ cardId }) {
    const response = await post({
      operationName: 'ArchiveCard',
      variables: {
        id: cardId
      },
      query: `#graphql
        mutation ArchiveCard($id: ID!) {
          archiveCard(id: $id) {
            id
            __typename
          }
        }
      `
    })

    return response.data.archiveCard
  }

  async getPipe ({ pipeId }) {
    console.log('Fetching pipe with ID:', pipeId)
    const response = await post({
      operationName: 'GetPipe',
      variables: {
        pipeId
      },
      query: `#graphql
        query GetPipe($pipeId: ID!) {
          pipe(pipeId: $pipeId) {
            id
            name
            stages {
              id
              name
            }
          }
        }
      `
    })

    return response.data.pipe
  }
}

export const fluxClient = new FluxClient()
