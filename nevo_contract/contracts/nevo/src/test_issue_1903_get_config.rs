#![cfg(test)]
//! `get_config` returns every global protocol parameter in one call and each
//! field matches its individual getter — issue #1903.

use super::*;
use soroban_sdk::{testutils::Address as _, Address, Env};

fn assert_matches_getters(client: &ContractClient, config: &ProtocolConfig) {
    assert_eq!(config.creation_fee, client.get_creation_fee());
    assert_eq!(
        config.refund_grace_period_ledgers,
        client.get_refund_grace_period_ledgers()
    );
    assert_eq!(
        config.emergency_grace_period_secs,
        client.get_emergency_grace_period_secs()
    );
    assert_eq!(config.max_title_length, client.get_max_title_length());
    assert_eq!(
        config.max_description_length,
        client.get_max_description_length()
    );
    assert_eq!(
        config.max_application_data_length,
        client.get_max_application_data_length()
    );
    assert_eq!(config.version, client.version());
}

#[test]
fn test_get_config_before_configuration() {
    let env = Env::default();
    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(&env, &contract_id);

    let config = client.get_config();

    assert_eq!(config.admin, None);
    assert_eq!(config.crowdfunding_token, None);
    assert_eq!(config.creation_fee, 0);
    assert_matches_getters(&client, &config);
}

#[test]
fn test_get_config_matches_individual_getters() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(Contract, ());
    let client = ContractClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let token = Address::generate(&env);
    client.set_admin(&admin);
    client.set_crowdfunding_token(&admin, &token);
    client.set_creation_fee(&admin, &250);

    let config = client.get_config();

    assert_eq!(config.admin, Some(admin));
    assert_eq!(
        config.crowdfunding_token,
        Some(client.get_crowdfunding_token())
    );
    assert_eq!(config.creation_fee, 250);
    assert_matches_getters(&client, &config);
}
